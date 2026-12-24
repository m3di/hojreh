import { and, desc, eq, ilike, lt, sql } from 'drizzle-orm'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { referenceField, toReference } from '../../../shared/references'
import { mergeTranslated, translatedPatch, translatedText } from '../../../shared/translated'
import { media } from '../../db/schema'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { downloadError, openPublicUrl } from './download'
import type { StoredMedia } from './ingest'
import { storeMedia } from './ingest'
import { withTransferSlot } from './slots'
import { mediaStorage } from './storage'
import { describeUsage, loadMedia, mediaUsage, mediaView, requireMedia } from './view'
import type { MediaRow } from './view'

const ALT_LENGTH = 300

/** What the caller may say about a new file. None of it is trusted to be true of the file itself. */
const about = {
  alt: translatedText(ALT_LENGTH).default({})
    .describe('What the picture shows, per language, for people who cannot see it and for search engines'),
  name: z.string().trim().max(120).optional().describe('A name for staff to find it by. Visitors never see it'),
  poster: referenceField('M', 'For a video: the image shown before it plays. Add that image first').optional(),
  width: z.int().min(16).max(16_384).optional().describe('For a video whose file does not state its size, such as WebM'),
  height: z.int().min(16).max(16_384).optional(),
  durationMs: z.int().min(1).max(24 * 60 * 60 * 1000).optional().describe('For a video whose file does not state its length'),
}

type About = { alt: MediaRow['alt'], name?: string, poster?: number }

export async function insertMedia(ctx: OperationContext, stored: StoredMedia, { alt, name, poster }: About) {
  if (poster !== undefined) await requirePoster(ctx, stored.kind, poster)
  const [row] = await ctx.db.insert(media)
    .values({ ...stored, alt: mergeTranslated(alt), name: name || null, posterId: poster ?? null }).returning()
  const { ref, kind, width, height } = mediaView(row!)
  ctx.audit({ target: ref, after: { kind, name: row!.name, alt: row!.alt, width, height } })
  return row!
}

async function requirePoster(ctx: OperationContext, kind: MediaRow['kind'], poster: number) {
  if (kind !== 'video') throw new OperationError('invalid_input', 'Only a video can have a poster.')
  await requireMedia(ctx, [poster], 'image')
}

async function viewOf(ctx: OperationContext, row: MediaRow) {
  return mediaView(row, await loadMedia(ctx, [row.posterId]))
}

/** Called by `server/api/panel/media.post.ts`, which gives it the request body. */
export const uploadMedia = defineOperation({
  name: 'media.upload',
  description: 'Stores an image or video sent as a stream. Only the panel\'s upload address can call it.',
  kind: 'write',
  input: z.strictObject({ file: z.instanceof(Readable), ...about }),
  permission: 'media.write',
  // A stream cannot travel over MCP. Agents use `media.import`.
  risk: 'never',
  prepare: (ctx, { file, ...given }) => withTransferSlot(ctx.actor, () => storeMedia(chunksOf(file, uploadError), given, ctx)),
  run: async (ctx, input, stored) => viewOf(ctx, await insertMedia(ctx, stored, input)),
})

export const importMedia = defineOperation({
  name: 'media.import',
  description: 'Downloads an image or video from a public https address and stores a copy. Images (JPEG, PNG, WebP, AVIF, '
    + 'GIF, up to 25 MB) are resized. Videos (MP4, WebM, up to 200 MB) keep their quality. Both lose hidden data, such as '
    + 'location. Import a few at a time. Use the returned reference, such as M-12, in products and categories. Only import files that the '
    + 'shop may use.',
  kind: 'write',
  input: z.strictObject({
    url: z.string().max(2000).describe('Direct address of the file itself, not of a page that shows it'),
    ...about,
  }),
  permission: 'media.write',
  risk: 'direct',
  prepare: (ctx, { url, ...given }) => withTransferSlot(ctx.actor, async () => {
    const response = await openPublicUrl(url)
    try {
      return await storeMedia(chunksOf(response, downloadError), given, ctx)
    }
    finally {
      response.destroy()
    }
  }),
  run: async (ctx, input, stored) => viewOf(ctx, await insertMedia(ctx, stored, input)),
})

/**
 * Reads a stream without closing it on an early stop, so that a refused upload can still be answered. Only
 * failures of the stream itself are translated: a full disk is not the sender's mistake.
 */
async function* chunksOf(stream: Readable, translate: (error: unknown) => unknown): AsyncGenerator<Buffer> {
  try {
    for await (const chunk of stream.iterator({ destroyOnReturn: false })) yield chunk
  }
  catch (error) {
    throw translate(error)
  }
}

const uploadError = () => new OperationError('invalid_input', 'The upload broke off before the end.', { reason: 'upload_incomplete' })

export const listMedia = defineOperation({
  name: 'media.list',
  description: 'Images and videos, newest first.',
  kind: 'read',
  input: z.strictObject({
    kind: z.enum(['image', 'video']).optional(),
    name: z.string().trim().min(1).max(120).optional().describe('Only items whose name contains this'),
    missingAlt: z.boolean().default(false).describe('Only items without a description in any language'),
    before: referenceField('M', 'To get the next page: the `next` of the last one').optional(),
    limit: z.int().min(1).max(100).default(30),
  }),
  permission: 'media.read',
  risk: 'direct',
  async run(ctx, { kind, name, missingAlt, before, limit }) {
    const rows = await ctx.db.select().from(media).where(and(
      kind && eq(media.kind, kind),
      name ? ilike(media.name, `%${name.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      missingAlt ? sql`${media.alt} = '{}'` : undefined,
      before ? lt(media.id, before) : undefined,
    )).orderBy(desc(media.id)).limit(limit + 1)
    const page = rows.slice(0, limit)
    const posters = await loadMedia(ctx, page.map(row => row.posterId))
    return {
      items: page.map(row => mediaView(row, posters)),
      next: rows.length > limit ? toReference('M', page.at(-1)!.id) : null,
    }
  },
})

async function getRow(ctx: ReviewContext, id: number, lock = false): Promise<MediaRow> {
  const query = ctx.db.select().from(media).where(eq(media.id, id))
  const [row] = await (lock ? query.for('update') : query)
  if (!row) throw new OperationError('not_found', `There is no media item ${toReference('M', id)}. media.list shows what exists.`)
  return row
}

export const getMedia = defineOperation({
  name: 'media.get',
  description: 'One image or video with its files, descriptions and where it is used.',
  kind: 'read',
  input: z.strictObject({ media: referenceField('M') }),
  permission: 'media.read',
  risk: 'direct',
  async run(ctx, { media: id }) {
    const usedBy = await mediaUsage(ctx, id)
    return { ...await viewOf(ctx, await getRow(ctx, id)), usedBy, places: await describeUsage(ctx, usedBy) }
  },
})

export const updateMedia = defineOperation({
  name: 'media.update',
  description: 'Changes the description, name, focus or poster of an image or video. The file itself cannot be replaced: add a new one.',
  kind: 'write',
  input: z.strictObject({
    media: referenceField('M'),
    alt: translatedPatch(ALT_LENGTH).optional().describe('Only the languages you send change; null removes one'),
    name: z.string().trim().max(120).nullable().optional(),
    poster: referenceField('M', 'Image shown before a video plays; null removes it').nullable().optional(),
    focus: z.strictObject({ x: z.int().min(0).max(100), y: z.int().min(0).max(100) }).nullable().optional()
      .describe('The point that stays in view wherever the picture is cropped, in percent from its left and top edge. A face at the upper middle: { "x": 50, "y": 20 }. null for the middle'),
  }),
  permission: 'media.write',
  risk: 'direct',
  async run(ctx, { media: id, alt, name, poster, focus }) {
    const before = await getRow(ctx, id, true)
    if (poster) await requirePoster(ctx, before.kind, poster)
    const [after] = await ctx.db.update(media).set({
      alt: mergeTranslated(before.alt, alt),
      name: name === undefined ? before.name : name || null,
      posterId: poster === undefined ? before.posterId : poster,
      focus: focus === undefined ? before.focus : focus,
    }).where(eq(media.id, id)).returning()
    const state = (row: MediaRow) => ({ alt: row.alt, name: row.name, poster: row.posterId && toReference('M', row.posterId), focus: row.focus })
    ctx.audit({ target: toReference('M', id), before: state(before), after: state(after!) })
    return viewOf(ctx, after!)
  },
})

async function requireUnused(ctx: ReviewContext, id: number): Promise<MediaRow> {
  // The lock waits for anyone who is attaching this item, so the check below sees it.
  const row = await getRow(ctx, id, true)
  const ref = toReference('M', id)
  const usedBy = await mediaUsage(ctx, id)
  if (usedBy.length) {
    throw new OperationError('conflict', `${ref} is used by ${usedBy.join(', ')}. Remove it there first.`, { reason: 'in_use', usedBy })
  }
  return row
}

export const deleteMedia = defineOperation({
  name: 'media.delete',
  description: 'Deletes an image or video and its files for good. Refused while something uses it.',
  kind: 'write',
  input: z.strictObject({ media: referenceField('M') }),
  permission: 'media.write',
  risk: 'approval',
  async review(ctx, { media: id }) {
    const { kind, name, alt } = await requireUnused(ctx, id)
    return [{ target: toReference('M', id), before: { kind, name, alt } }]
  },
  async run(ctx, { media: id }) {
    const row = await requireUnused(ctx, id)
    const ref = toReference('M', id)
    await ctx.db.delete(media).where(eq(media.id, id))
    ctx.audit({ target: ref, before: { kind: row.kind, name: row.name, alt: row.alt } })
    ctx.afterCommit(async () => {
      const storage = mediaStorage()
      const results = await Promise.allSettled(row.files.map(file => storage.delete(file.key)))
      const failed = results.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
    })
    return { deleted: ref }
  },
})

export const mediaOperations = [
  uploadMedia, importMedia, listMedia, getMedia, updateMedia, deleteMedia,
] as const
