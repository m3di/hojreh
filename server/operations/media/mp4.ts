import type { FileHandle } from 'node:fs/promises'
import { OperationError } from '../errors'
import { DamagedFile, readAt, unlessDamaged, zeroAt } from './patch-file'

export interface VideoFacts {
  width: number | null
  height: number | null
  durationMs: number | null
}

/** The index of a long video is a few megabytes; more than this is not worth reading into memory. */
const MAX_INDEX_BYTES = 16 * 1024 * 1024
const MAX_BOXES = 100_000

/**
 * What a player needs, by the box it is in. Phones write the place, their model and more into other boxes: `udta`
 * (©xyz), `meta` (com.apple.quicktime.location), `uuid` (XMP), at every level. A list of what is allowed cannot
 * miss a kind that nobody here has heard of.
 */
const KEPT: Record<string, string[]> = {
  file: ['ftyp', 'styp', 'moov', 'mdat', 'moof', 'mfra', 'sidx', 'ssix'],
  moov: ['mvhd', 'trak', 'mvex', 'iods'],
  trak: ['tkhd', 'edts', 'mdia'],
  mdia: ['mdhd', 'hdlr', 'elng', 'minf'],
  minf: ['vmhd', 'smhd', 'hdlr', 'dinf', 'stbl'],
  moof: ['mfhd', 'traf'],
  traf: ['tfhd', 'tfdt', 'trun', 'sbgp', 'sgpd', 'subs', 'saiz', 'saio', 'senc'],
}

/**
 * Removes everything that is not picture or sound from an MP4 file, in place, and reads its size and length.
 *
 * Removed boxes become `free` boxes full of zeros. Nothing moves, so the positions in the index stay right and
 * the picture and sound are untouched, byte for byte. Tracks of other kinds go too, with their data: action
 * cameras and drones record the position there, second by second.
 *
 * Null when the file is cut off or damaged. Single facts are null when the file does not state them.
 */
export const cleanMp4 = (file: FileHandle): Promise<VideoFacts | null> => unlessDamaged(async () => {
  const { size } = await file.stat()
  let facts: VideoFacts | null = null
  let fragmented = false
  let count = 0
  for (let position = 0; position < size; count++) {
    if (count > MAX_BOXES) throw new DamagedFile()
    const box = readBox(await readAt(file, position, Math.min(16, size - position)), 0, size - position)
    if (!KEPT.file!.includes(box.type)) {
      await file.write('free', position + 4, 'latin1')
      await zeroAt(file, position + box.start, box.size - box.start)
    }
    else if (box.type === 'moov' || box.type === 'moof') {
      if (box.size > MAX_INDEX_BYTES) throw new DamagedFile()
      const data = await readAt(file, position, box.size)
      fragmented ||= box.type === 'moof' || children(data, box).some(child => child.type === 'mvex')
      if (box.type === 'moov') {
        facts = factsOf(data, box)
        await removeOtherTracks(file, size, data, box, fragmented)
      }
      cleanBox(data, box)
      await file.write(data, 0, data.length, position)
    }
    position += box.size
  }
  if (!facts) throw new DamagedFile()
  return facts
})

/** `start` and `end` limit the content; `size` counts the header too. */
interface Box { type: string, at: number, start: number, end: number, size: number }

function readBox(data: Buffer, at: number, available: number): Box {
  if (available < 8) throw new DamagedFile()
  let size = data.readUInt32BE(at)
  let header = 8
  if (size === 1) {
    if (available < 16) throw new DamagedFile()
    size = Number(data.readBigUInt64BE(at + 8))
    header = 16
  }
  else if (size === 0) {
    size = available
  }
  if (size < header || size > available) throw new DamagedFile()
  return { type: data.toString('latin1', at + 4, at + 8), at, start: at + header, end: at + size, size }
}

function children(data: Buffer, parent: Pick<Box, 'start' | 'end'>): Box[] {
  const found: Box[] = []
  for (let at = parent.start; at < parent.end;) {
    // Some programs end a list with a few zeros.
    if (data.subarray(at, parent.end).every(byte => byte === 0)) break
    const box = readBox(data, at, parent.end - at)
    found.push(box)
    at = box.end
  }
  return found
}

const child = (data: Buffer, parent: Box | undefined, type: string) => parent && children(data, parent).find(box => box.type === type)

function blank(data: Buffer, box: Box) {
  data.write('free', box.at + 4, 'latin1')
  data.fill(0, box.start, box.end)
}

/** Removes what is not allowed inside a box, at every level, and the times of recording. */
function cleanBox(data: Buffer, parent: Box) {
  const kept = KEPT[parent.type]
  if (!kept) return
  for (const box of children(data, parent)) {
    if (!kept.includes(box.type)) {
      blank(data, box)
      continue
    }
    if (['mvhd', 'tkhd', 'mdhd'].includes(box.type)) {
      // Version and flags, then when it was made and changed. Zero means unknown.
      data.fill(0, box.start + 4, Math.min(box.end, box.start + 4 + (data[box.start] === 1 ? 16 : 8)))
    }
    cleanBox(data, box)
  }
}

const handlerOf = (data: Buffer, track: Box) => {
  const handler = child(data, child(data, track, 'mdia'), 'hdlr')
  if (!handler || handler.end < handler.start + 12) throw new DamagedFile()
  return data.toString('latin1', handler.start + 8, handler.start + 12)
}

/** Blanks tracks that are neither picture nor sound, first their data in the file and then their entry in the index. */
async function removeOtherTracks(file: FileHandle, fileSize: number, data: Buffer, moov: Box, fragmented: boolean) {
  for (const track of children(data, moov).filter(box => box.type === 'trak')) {
    if (['vide', 'soun'].includes(handlerOf(data, track))) continue
    if (fragmented) throw extraTracks()
    let total = 0
    for (const [position, length] of trackData(data, track)) {
      total += length
      // More data than the file has: a made-up index that would keep the server writing.
      if (position + length > fileSize || total > fileSize) throw new DamagedFile()
      await zeroAt(file, position, length)
    }
    blank(data, track)
  }
}

export const extraTracks = () => new OperationError(
  'invalid_input', 'The video has more than picture and sound in it, such as subtitles or positions, and they cannot be '
  + 'removed from this kind of file. Export it again with only picture and sound.', { reason: 'extra_tracks' })

/** Where the data of a track is: position and length of each chunk. */
function trackData(data: Buffer, track: Box): [position: number, length: number][] {
  const table = child(data, child(data, child(data, track, 'mdia'), 'minf'), 'stbl')
  const [sizes, chunks, offsets, longOffsets] = ['stsz', 'stsc', 'stco', 'co64'].map(type => child(data, table, type))
  const places = offsets ?? longOffsets
  if (!sizes || !chunks || !places) throw new DamagedFile()
  const list = (box: Box, width: number, skip = 4) => {
    const count = data.readUInt32BE(box.start + skip)
    if (box.start + skip + 4 + count * width > box.end) throw new DamagedFile()
    return { count, at: (index: number) => box.start + skip + 4 + index * width }
  }
  const positions = list(places, longOffsets === places ? 8 : 4)
  const groups = list(chunks, 12)
  const fixed = data.readUInt32BE(sizes.start + 4)
  const single = fixed ? null : list(sizes, 4, 8)
  const result: [number, number][] = []
  let sample = 0
  for (let group = 0; group < groups.count; group++) {
    const first = data.readUInt32BE(groups.at(group))
    const until = group + 1 < groups.count ? data.readUInt32BE(groups.at(group + 1)) : positions.count + 1
    const perChunk = data.readUInt32BE(groups.at(group) + 4)
    if (first < 1 || until > positions.count + 1) throw new DamagedFile()
    for (let chunk = first - 1; chunk < until - 1; chunk++) {
      let length = perChunk * fixed
      if (single) {
        if (sample + perChunk > single.count) throw new DamagedFile()
        for (const end = sample + perChunk; sample < end; sample++) length += data.readUInt32BE(single.at(sample))
      }
      const at = positions.at(chunk)
      result.push([longOffsets === places ? Number(data.readBigUInt64BE(at)) : data.readUInt32BE(at), length])
    }
  }
  return result
}

function factsOf(data: Buffer, moov: Box): VideoFacts {
  const header = child(data, moov, 'mvhd')
  const picture = children(data, moov).find(box => box.type === 'trak' && handlerOf(data, box) === 'vide')
  const shape = child(data, picture, 'tkhd')
  // No picture, or an index in a form that cleaning would destroy.
  if (!picture) throw new DamagedFile()
  return {
    ...shape ? sizeOf(data.subarray(shape.start, shape.end)) : { width: null, height: null },
    durationMs: header ? durationOf(data.subarray(header.start, header.end)) : null,
  }
}

function durationOf(mvhd: Buffer): number | null {
  const long = mvhd[0] === 1
  const scale = mvhd.readUInt32BE(long ? 20 : 12)
  const units = long ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16)
  const ms = Math.round(units / scale * 1000)
  // All ones means unknown.
  return ms > 0 && ms < 24 * 60 * 60 * 1000 ? ms : null
}

function sizeOf(tkhd: Buffer): Pick<VideoFacts, 'width' | 'height'> {
  const matrix = tkhd[0] === 1 ? 52 : 40
  const width = Math.round(tkhd.readUInt32BE(matrix + 36) / 65536)
  const height = Math.round(tkhd.readUInt32BE(matrix + 40) / 65536)
  if (!width || !height || width > 16_384 || height > 16_384) return { width: null, height: null }
  // Phones store upright videos on their side, with a matrix that turns them.
  const turned = tkhd.readInt32BE(matrix) === 0 && tkhd.readInt32BE(matrix + 4) !== 0
  return turned ? { width: height, height: width } : { width, height }
}
