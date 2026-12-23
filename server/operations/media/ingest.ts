import { randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { media, MediaFile } from '../../db/schema'
import type { PrepareContext } from '../define'
import { getConfig } from '../../runtime'
import { OperationError } from '../errors'
import { detectFormat, HEAD_BYTES } from './detect'
import { processImage } from './image'
import { mediaStorage } from './storage'
import { cleanMp4 } from './mp4'
import type { VideoFacts } from './mp4'
import { cleanWebm } from './webm'

const MB = 1024 * 1024
export const MAX_IMAGE_BYTES = 25 * MB
export const MAX_VIDEO_BYTES = 200 * MB

export type StoredMedia = Pick<typeof media.$inferInsert, 'kind' | 'width' | 'height' | 'durationMs' | 'placeholder' | 'files'>

export interface GivenFacts {
  width?: number
  height?: number
  durationMs?: number
}

/**
 * Reads an image or video of unknown origin and stores what the shop will serve. The file waits on disk and not in
 * memory, reading stops at the size limit, and what was stored is removed again if the operation fails.
 */
export async function storeMedia(source: AsyncIterable<Buffer>, given: GivenFacts, ctx: PrepareContext): Promise<StoredMedia> {
  const chunks = source[Symbol.asyncIterator]()
  const head: Buffer[] = []
  let headBytes = 0
  while (headBytes < HEAD_BYTES) {
    const { done, value } = await chunks.next()
    if (done) break
    head.push(value)
    headBytes += value.length
  }
  const start = Buffer.concat(head)
  const format = detectFormat(start.subarray(0, HEAD_BYTES))
  // WebM does not state its size in a place that is cheap to read. Ask before taking the whole file.
  if (format.type === 'webm') requireSize(given)
  const limit = format.kind === 'image' ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES

  async function* limited() {
    let bytes = start.length
    yield start
    for (;;) {
      if (bytes > limit) throw tooLarge(format.kind, limit)
      const { done, value } = await chunks.next()
      if (done) return
      bytes += value.length
      yield value
    }
  }

  // Once as it arrived and once as it will be served.
  return withDiskSpace(limit * 2, folder => withTemporaryFile(folder, Readable.from(limited(), { objectMode: false }), path =>
    format.kind === 'image' ? storeImage(path, ctx) : storeVideo(path, format.type, given, ctx)))
}

function newFile(ctx: PrepareContext) {
  const id = randomBytes(12).toString('hex')
  const storage = mediaStorage()
  return { id, put(key: string, data: Buffer | Readable) {
    ctx.afterRollback(() => storage.delete(key))
    return storage.put(key, data)
  } }
}

async function storeImage(path: string, ctx: PrepareContext): Promise<StoredMedia> {
  const { id, put } = newFile(ctx)
  const { versions, placeholder } = await processImage(() => readFile(path))
  const files: MediaFile[] = []
  for (const { data, width, height } of versions) {
    const key = `images/${id}-${width}.webp`
    await put(key, data)
    files.push({ key, contentType: 'image/webp', bytes: data.length, width, height })
  }
  const { width, height } = files.at(-1)!
  return { kind: 'image', width, height, placeholder, files }
}

async function storeVideo(path: string, type: 'mp4' | 'webm', given: GivenFacts, ctx: PrepareContext): Promise<StoredMedia> {
  const file = await open(path, 'r+')
  let facts: VideoFacts | null
  try {
    facts = await (type === 'mp4' ? cleanMp4(file) : cleanWebm(file))
  }
  finally {
    await file.close()
  }
  if (!facts) throw new OperationError('invalid_input', 'The video is damaged or incomplete.', { reason: 'unreadable_video' })
  const { width, height } = facts.width && facts.height ? facts : requireSize(given)

  const { id, put } = newFile(ctx)
  const key = `videos/${id}.${type}`
  const { size } = await stat(path)
  await put(key, createReadStream(path))
  return {
    kind: 'video', width, height, durationMs: facts.durationMs ?? given.durationMs ?? null,
    files: [{ key, contentType: `video/${type}`, bytes: size, width: width!, height: height! }],
  }
}

/** Left free for the database and logs, which stop the whole shop when they cannot write. */
const KEPT_FREE = 500 * MB
let promised = 0

/** Refuses work that could fill the disk, counting what other uploads may still write. */
async function withDiskSpace<Result>(bytes: number, work: (folder: string) => Promise<Result>): Promise<Result> {
  const folder = join(getConfig().uploadsDir, 'incoming')
  await mkdir(folder, { recursive: true })
  promised += bytes
  try {
    const { bavail, bsize } = await statfs(folder)
    if (bavail * bsize < promised + KEPT_FREE) throw diskFull()
    return await work(folder)
  }
  catch (error) {
    throw (error as NodeJS.ErrnoException).code === 'ENOSPC' ? diskFull() : error
  }
  finally {
    promised -= bytes
  }
}

const diskFull = () => new OperationError('unavailable', 'The server\'s disk is almost full, so no files can be added. Whoever runs the server has to free space.', {
  reason: 'disk_full',
})

/** Keeps a stream in a file while `work` uses it. A crash can leave the file, which the next start removes. */
async function withTemporaryFile<Result>(folder: string, data: Readable, work: (path: string) => Promise<Result>): Promise<Result> {
  const path = join(folder, `${randomUUID()}.tmp`)
  try {
    await pipeline(data, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
    return await work(path)
  }
  finally {
    await rm(path, { force: true })
  }
}

export function tooLarge(kind: 'image' | 'video', limit: number) {
  return new OperationError('invalid_input', `The ${kind} is larger than ${limit / MB} MB.`, { reason: 'too_large', maxBytes: limit })
}

function requireSize({ width, height }: GivenFacts) {
  if (width && height) return { width, height }
  throw new OperationError('invalid_input', 'The size of this video cannot be read from the file. Send its width and height in pixels.', {
    reason: 'size_needed',
  })
}
