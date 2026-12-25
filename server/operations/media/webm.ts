import type { FileHandle } from 'node:fs/promises'
import { extraTracks } from './mp4'
import type { VideoFacts } from './mp4'
import { DamagedFile, readAt, unlessDamaged, zeroAt } from './patch-file'

const HEADER = 0x1A45DFA3
const SEGMENT = 0x18538067
const INFO = 0x1549A966
const TRACKS = 0x1654AE6B
const CLUSTER = 0x1F43B675
const TRACK = 0xAE
const TRACK_TYPE = 0x83
const TRACK_NAME = 0x536E
const CHECKSUM = 0xBF

/** SeekHead, Info, Tracks, Cues and Cluster; then what a cluster holds: times, positions, sizes and frames. */
const KEPT = new Set([0x114D9B74, INFO, TRACKS, 0x1C53BB6B, CLUSTER, 0xE7, 0xA7, 0xAB, 0xA3, 0xA0])
/** Time scale, length, and the two program names that the format requires. */
const KEPT_INFO = new Set([0x2AD7B1, 0x4489, 0x4D80, 0x5741])

const MAX_INDEX_BYTES = 4 * 1024 * 1024
const MAX_ELEMENTS = 2_000_000

/**
 * Removes tags, attachments, chapters, titles and dates from a WebM file, in place: they become `Void` elements
 * full of zeros, so nothing moves and picture and sound stay as they are. Null when the file is damaged. The
 * size and length are not read.
 */
export const cleanWebm = (file: FileHandle): Promise<VideoFacts | null> => unlessDamaged(async () => {
  const { size } = await file.stat()
  let hasTracks = false
  let count = 0
  // Segment and Cluster may leave their length open, as recorders do that write while filming. Stepping into those
  // makes the walk flat, which works because their contents have different ids.
  for (let position = 0; position < size;) {
    if (++count > MAX_ELEMENTS) throw new DamagedFile()
    const element = readElement(await readAt(file, position, Math.min(12, size - position)), 0)
    const isOpen = element.length === null
    if (count === 1 ? element.id !== HEADER : count === 2 && element.id !== SEGMENT) throw new DamagedFile()
    if (isOpen && element.id !== SEGMENT && element.id !== CLUSTER) throw new DamagedFile()
    if (!isOpen && element.header + element.length! > size - position) throw new DamagedFile()
    if (count === 2 || isOpen) {
      position += element.header
      continue
    }
    const total = element.header + element.length!
    if (element.id === INFO || element.id === TRACKS) {
      if (total > MAX_INDEX_BYTES) throw new DamagedFile()
      const data = await readAt(file, position, total)
      if (element.id === INFO) cleanInfo(data, element.header)
      else cleanTracks(data, element.header)
      hasTracks ||= element.id === TRACKS
      await file.write(data, 0, total, position)
    }
    else if (count > 1 && !KEPT.has(element.id)) {
      const header = voidHeader(total)
      await file.write(header, 0, header.length, position)
      await zeroAt(file, position + header.length, total - header.length)
    }
    position += total
  }
  if (!hasTracks) throw new DamagedFile()
  return { width: null, height: null, durationMs: null }
})

interface Element { id: number, header: number, length: number | null, at: number }

/** An id and a length, each with its own width in the leading zeros of its first byte. */
function readElement(data: Buffer, at: number): Element {
  const idBytes = Math.clz32(data.readUInt8(at)) - 23
  if (idBytes > 4) throw new DamagedFile()
  const id = data.readUIntBE(at, idBytes)
  const first = data.readUInt8(at + idBytes)
  const lengthBytes = Math.clz32(first) - 23
  if (lengthBytes > 8) throw new DamagedFile()
  let length = BigInt(first & (0xFF >> lengthBytes))
  for (let index = 1; index < lengthBytes; index++) length = length << 8n | BigInt(data.readUInt8(at + idBytes + index))
  const isOpen = length === (1n << BigInt(7 * lengthBytes)) - 1n
  return { id, header: idBytes + lengthBytes, length: isOpen ? null : Number(length), at }
}

function children(data: Buffer, start: number, end: number): (Element & { start: number, end: number })[] {
  const found = []
  for (let at = start; at < end;) {
    const element = readElement(data, at)
    const next = at + element.header + (element.length ?? Infinity)
    if (next > end) throw new DamagedFile()
    found.push({ ...element, start: at + element.header, end: next })
    at = next
  }
  return found
}

/** The start of a Void element that takes up exactly `total` bytes. */
function voidHeader(total: number): Buffer {
  if (total < 9) return Buffer.from([0xEC, 0x80 | total - 2])
  const header = Buffer.from([0xEC, 0x01, 0, 0, 0, 0, 0, 0, 0])
  header.writeUIntBE(total - 9, 3, 6)
  return header
}

function blank(data: Buffer, { at, end }: { at: number, end: number }) {
  data.fill(0, at, end)
  voidHeader(end - at).copy(data, at)
}

function cleanInfo(data: Buffer, start: number) {
  for (const element of children(data, start, data.length)) if (!KEPT_INFO.has(element.id)) blank(data, element)
}

function cleanTracks(data: Buffer, start: number) {
  for (const track of children(data, start, data.length)) {
    // The checksum would no longer be right.
    if (track.id === CHECKSUM) blank(data, track)
    if (track.id !== TRACK) continue
    for (const element of children(data, track.start, track.end)) {
      // 1 is picture and 2 is sound.
      if (element.id === TRACK_TYPE && ![1, 2].includes(data.readUIntBE(element.start, element.length!))) throw extraTracks()
      if ([TRACK_NAME, CHECKSUM].includes(element.id)) blank(data, element)
    }
  }
}
