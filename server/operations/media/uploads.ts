import { and, eq, gt, isNull } from 'drizzle-orm'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { toReference } from '../../../shared/references'
import { connectionActor, stillActive } from '../../auth/connections'
import type { Database } from '../../db/client'
import { mcpConnections, mediaUploads, staff } from '../../db/schema'
import { getConfig } from '../../runtime'
import { hashToken, newToken } from '../../security/tokens'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, storeMedia } from './ingest'
import { about, chunksOf, insertMedia, uploadError } from './insert'
import { withTransferSlot } from './slots'
import { requireMedia } from './view'

const LIFE = 60 * 60 * 1000
const MAX_FILES = 20
/** Unused addresses that one connection may have. */
const MAX_OPEN = 100
const MB = 1024 * 1024

const KINDS: Record<string, 'image' | 'video'> = {
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', avif: 'image', gif: 'image', mp4: 'video', m4v: 'video', webm: 'video',
}

const kindOf = (filename: string) => KINDS[/\.([a-z\d]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? '']

export const requestUpload = defineOperation({
  name: 'media.request-upload',
  description: 'For files on your own computer: gives an address for each, where one plain HTTP request stores it, such as '
    + '`curl -T photo.jpg "<url>"`. The file is the body, not a form. The answer has the reference to use, such as M-12, or says what is wrong. '
    + 'Images: JPEG, PNG, WebP, AVIF, GIF, up to 25 MB. Videos: MP4, WebM, up to 200 MB. An address works for an hour and '
    + 'stores one file. For a video make a picture first, such as `ffmpeg -ss 1 -i clip.mp4 -frames:v 1 clip.jpg`, upload it, and '
    + 'add its reference to the address of the video: `<url>&poster=M-12`. Only send files that the shop may use.',
  kind: 'write',
  input: z.strictObject({
    files: z.array(z.strictObject({
      filename: z.string().trim().min(3).max(200).refine(kindOf, 'Must end in .jpg, .png, .webp, .avif, .gif, .mp4 or .webm. Convert other files, such as HEIC or MOV, first')
        .describe('Such as photo.jpg'),
      ...about,
    })).min(1).max(MAX_FILES),
  }),
  permission: 'media.write',
  risk: 'direct',
  destructive: false,
  async run(ctx, { files }) {
    const { actor } = ctx
    // The panel has an upload of its own, which needs no address.
    if (actor.type !== 'mcp') throw new OperationError('invalid_input', 'Only a connected agent needs an upload address.')
    if (files.some(file => file.poster && kindOf(file.filename) !== 'video')) throw new OperationError('invalid_input', 'Only a video can have a poster.')
    await requireMedia(ctx, files.map(file => file.poster), 'image')
    const open = await ctx.db.$count(mediaUploads, and(
      eq(mediaUploads.connectionId, actor.connectionId), isNull(mediaUploads.mediaRef), gt(mediaUploads.expiresAt, ctx.now)))
    if (open + files.length > MAX_OPEN) {
      throw new OperationError('rate_limited', `This connection has ${open} unused upload addresses. Use those first.`, { reason: 'uploads_open', retryAfterSeconds: LIFE / 1000 })
    }
    const expiresAt = new Date(ctx.now.getTime() + LIFE)
    const uploads = files.map(({ filename, poster, ...details }) => {
      const kind = kindOf(filename)!
      const token = newToken('upload')
      ctx.markSecret(token)
      return {
        row: {
          tokenHash: hashToken(token), connectionId: actor.connectionId, kind, expiresAt,
          details: { name: filename.slice(0, 120), ...details, ...poster && { poster: toReference('M', poster) } },
        },
        given: { filename, url: `${getConfig().url}/api/upload?key=${token}`, maxMegabytes: (kind === 'image' ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES) / MB },
      }
    })
    await ctx.db.insert(mediaUploads).values(uploads.map(upload => upload.row))
    ctx.audit({ target: 'media/uploads', after: { files: files.map(file => file.filename), expiresAt } })
    return { uploads: uploads.map(upload => upload.given), expiresAt }
  },
})

const refuse = (code: 'not_found' | 'conflict', reason: string, message: string, more?: object) =>
  new OperationError(code, `${message} Get a new one with media_request_upload.`, { reason, ...more })
const unknown = () => refuse('not_found', 'upload_unknown', 'This upload address does not work: it is incomplete, or its connection has ended.')
const used = (media: string) => refuse('conflict', 'upload_used', `This upload address was used: its file is ${media}.`, { media })

/** The agent behind an upload address, and what it said about the file. Throws unless the address can still be used. */
export async function findUpload(db: Database, token: string) {
  const now = new Date()
  const [row] = !/^hojreh_upload_[\w-]{43}$/.test(token)
    ? []
    : await db.select({ upload: mediaUploads, connection: mcpConnections, staffName: staff.name, role: staff.role }).from(mediaUploads)
        .innerJoin(mcpConnections, eq(mcpConnections.id, mediaUploads.connectionId))
        .innerJoin(staff, eq(staff.id, mcpConnections.staffId))
        .where(and(eq(mediaUploads.tokenHash, hashToken(token)), ...stillActive(now)))
  if (!row) throw unknown()
  const { tokenHash, kind, details, mediaRef, expiresAt } = row.upload
  if (mediaRef) throw used(mediaRef)
  if (expiresAt <= now) throw refuse('not_found', 'upload_expired', 'This upload address has expired.')
  return { actor: connectionActor(row), upload: tokenHash, kind, details }
}

/**
 * Called by `server/api/upload.ts`, which found the address and gives the request body. It is not in the registry, so
 * nobody can call it by name: a file does not fit into a tool call.
 */
export const receiveMedia = defineOperation({
  name: 'media.receive',
  description: 'Stores the file that was sent to an address from media.request-upload.',
  kind: 'write',
  input: z.strictObject({ upload: z.string(), file: z.instanceof(Readable), ...about }),
  permission: 'media.write',
  risk: 'direct',
  prepare: (ctx, { file, upload: _, ...given }) => withTransferSlot(ctx.actor, () => storeMedia(chunksOf(file, uploadError), given, ctx)),
  async run(ctx, { upload, ...input }, stored) {
    // Locked until the file is saved. Two sent at once to one address wait here, and only one is kept.
    // Access can end while a large file is on its way.
    const [row] = await ctx.db.select({ kind: mediaUploads.kind, mediaRef: mediaUploads.mediaRef }).from(mediaUploads)
      .innerJoin(mcpConnections, eq(mcpConnections.id, mediaUploads.connectionId))
      .innerJoin(staff, eq(staff.id, mcpConnections.staffId))
      .where(and(eq(mediaUploads.tokenHash, upload), ...stillActive(ctx.now))).for('update', { of: mediaUploads })
    if (!row) throw unknown()
    if (row.mediaRef) throw used(row.mediaRef)
    if (row.kind !== stored.kind) {
      throw new OperationError('invalid_input', `This address is for ${row.kind === 'image' ? 'an image' : 'a video'}, but the file is ${stored.kind === 'image' ? 'an image' : 'a video'}. Ask for one with the right file name.`, { reason: 'wrong_kind' })
    }
    const saved = await insertMedia(ctx, stored, input)
    const ref = toReference('M', saved.id)
    await ctx.db.update(mediaUploads).set({ mediaRef: ref }).where(eq(mediaUploads.tokenHash, upload))
    const { kind, name, width, height, durationMs, posterId } = saved
    return {
      ref, kind, name, width, height, ...kind === 'video' && {
        durationMs, poster: posterId && toReference('M', posterId),
        ...!posterId && { hint: 'Without a poster, visitors see an empty frame until the video loads. Upload an image and set it with media_update.' },
      },
    }
  },
})
