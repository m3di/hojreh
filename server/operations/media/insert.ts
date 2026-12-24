import type { Readable } from 'node:stream'
import { z } from 'zod'
import { referenceField } from '../../../shared/references'
import { mergeTranslated, translatedText } from '../../../shared/translated'
import { media } from '../../db/schema'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'
import type { StoredMedia } from './ingest'
import { mediaView, requireMedia } from './view'
import type { MediaRow } from './view'

export const ALT_LENGTH = 300

/** What the caller may say about a new file. None of it is trusted to be true of the file itself. */
export const about = {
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

export async function requirePoster(ctx: OperationContext, kind: MediaRow['kind'], poster: number) {
  if (kind !== 'video') throw new OperationError('invalid_input', 'Only a video can have a poster.')
  await requireMedia(ctx, [poster], 'image')
}

/**
 * Reads a stream without closing it on an early stop, so that a refused upload can still be answered. Only
 * failures of the stream itself are translated: a full disk is not the sender's mistake.
 */
export async function* chunksOf(stream: Readable, translate: (error: unknown) => unknown): AsyncGenerator<Buffer> {
  try {
    for await (const chunk of stream.iterator({ destroyOnReturn: false })) yield chunk
  }
  catch (error) {
    throw translate(error)
  }
}

export const uploadError = () => new OperationError('invalid_input', 'The upload broke off before the end.', { reason: 'upload_incomplete' })
