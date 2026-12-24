import { inArray, or, sql } from 'drizzle-orm'
import { parseReference, toReference } from '../../../shared/references'
import type { ReferencePrefix } from '../../../shared/references'
import type { Language } from '../../../shared/languages'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import { media } from '../../db/schema'
import type { OperationContext, ReviewContext } from '../define'
import { OperationError } from '../errors'
import { mediaStorage } from './storage'

export type MediaRow = typeof media.$inferSelect

/** The items with these ids and the posters of the videos among them, in one query. */
export async function loadMedia(ctx: OperationContext, ids: Iterable<number | null>): Promise<Map<number, MediaRow>> {
  const wanted = [...new Set(ids)].filter(id => id !== null)
  if (!wanted.length) return new Map()
  const posters = ctx.db.select({ id: media.posterId }).from(media).where(inArray(media.id, wanted))
  const rows = await ctx.db.select().from(media).where(or(inArray(media.id, wanted), inArray(media.id, posters)))
  return new Map(rows.map(row => [row.id, row]))
}

/** Media named inside a document such as a theme: every text that is exactly a reference, like `"M-12"`. */
export function mediaNamedIn(value: unknown): number[] {
  if (typeof value === 'string') return /^M-[1-9]\d{0,8}$/.test(value) ? [Number(value.slice(2))] : []
  if (typeof value !== 'object' || value === null) return []
  return [...new Set(Object.values(value).flatMap(mediaNamedIn))]
}

/** Those that do not exist. The others are kept from being deleted until this transaction ends. */
export async function missingMedia(ctx: OperationContext, ids: number[]): Promise<number[]> {
  if (!ids.length) return []
  const rows = await ctx.db.select({ id: media.id }).from(media).where(inArray(media.id, ids)).orderBy(media.id).for('key share')
  return ids.filter(id => !rows.some(row => row.id === id))
}

/** Refuses references to media that do not exist or have the wrong kind, and keeps the rest from being deleted meanwhile. */
export async function requireMedia(ctx: OperationContext, ids: (number | null | undefined)[], kind?: 'image'): Promise<void> {
  const wanted = [...new Set(ids)].filter(id => id !== null && id !== undefined)
  if (!wanted.length) return
  const rows = await ctx.db.select({ id: media.id, kind: media.kind }).from(media)
    .where(inArray(media.id, wanted)).orderBy(media.id).for('key share')
  const missing = wanted.filter(id => !rows.some(row => row.id === id)).map(id => toReference('M', id))
  if (missing.length) throw new OperationError('not_found', `There is no media item ${missing.join(', ')}. media.list shows what exists.`, { missing })
  const wrong = kind ? rows.filter(row => row.kind !== kind).map(row => toReference('M', row.id)) : []
  if (wrong.length) throw new OperationError('invalid_input', `${wrong.join(', ')} is a video, but an image is needed here.`, { wrong })
}

/** For staff: every translation, and everything about the files. */
export function mediaView(row: MediaRow, all?: Map<number, MediaRow>) {
  const storage = mediaStorage()
  const poster = row.posterId === null ? undefined : all?.get(row.posterId)
  return {
    ref: toReference('M', row.id),
    kind: row.kind,
    name: row.name,
    alt: row.alt,
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    placeholder: row.placeholder,
    focus: row.focus,
    files: row.files.map(({ key, ...file }) => ({ url: storage.publicUrl(key), ...file })),
    poster: row.posterId === null ? null : { ref: toReference('M', row.posterId), url: poster ? storage.publicUrl(poster.files.at(-1)!.key) : null, focus: row.focus ?? poster?.focus ?? null },
    createdAt: row.createdAt,
  }
}

export interface PublicImage {
  ref: string
  alt: string
  width: number
  height: number
  placeholder: string | null
  /** What a crop keeps in view, in percent from the top left corner. Left out for the middle. */
  focus?: { x: number, y: number }
  /** Smallest first. Join them as `url widthw` for `srcset`; the last one suits `src`. */
  sources: { url: string, width: number, contentType: string }[]
}

export interface PublicVideo extends Omit<PublicImage, 'placeholder'> {
  durationMs: number | null
  poster: PublicImage | null
}

export type PublicMedia = ({ kind: 'image' } & PublicImage) | ({ kind: 'video' } & PublicVideo)

/** Makes the storefront's view of loaded media, in one language. */
export function publicMedia(all: Map<number, MediaRow>, language: Language, fallback: Language) {
  const storage = mediaStorage()
  const common = (row: MediaRow) => ({
    ref: toReference('M', row.id),
    alt: pickTranslation(row.alt, language, fallback),
    width: row.width!,
    height: row.height!,
    ...row.focus && { focus: row.focus },
    sources: row.files.map(file => ({ url: storage.publicUrl(file.key), width: file.width ?? row.width!, contentType: file.contentType })),
  })
  function image(id: number | null): PublicImage | null {
    const row = id === null ? undefined : all.get(id)
    return row?.kind === 'image' ? { ...common(row), placeholder: row.placeholder } : null
  }
  function item(id: number): PublicMedia | null {
    const row = all.get(id)
    if (!row) return null
    if (row.kind === 'image') return { kind: 'image', ...image(id)! }
    const poster = image(row.posterId)
    // One point for both, or the picture would jump when the video starts.
    const focus = row.focus ?? poster?.focus
    return { kind: 'video', ...common(row), ...focus && { focus }, durationMs: row.durationMs, poster: poster && { ...poster, ...focus && { focus } } }
  }
  return { image, item }
}

/**
 * Where an item is used, as references. Themes and settings name media inside their documents. Older theme
 * versions do not count, or a photo that must go could never be deleted; restoring one reports what is missing.
 */
export async function mediaUsage(ctx: ReviewContext, id: number): Promise<string[]> {
  const path = sql`'$.** ? (@ == $ref)'::jsonpath, ${JSON.stringify({ ref: toReference('M', id) })}::jsonb`
  const { rows } = await ctx.db.execute<{ used_by: string }>(sql`
    select 'P-' || product_id as used_by from product_media where media_id = ${id}
    union select 'V-' || id from variants where image_id = ${id}
    union select 'C-' || id from categories where image_id = ${id}
    union select 'M-' || id from media where poster_id = ${id}
    union select 'theme/draft' from theme_draft where jsonb_path_exists(doc, ${path})
    union select 'theme/published' from (select doc from theme_versions order by version desc limit 1) live
      where jsonb_path_exists(doc, ${path})
    union select 'T-' || id from pages where jsonb_path_exists(draft, ${path}) or jsonb_path_exists(published, ${path})
    union select 'settings' from settings where jsonb_path_exists(doc, ${path})
    order by 1 limit 50`)
  return rows.map(row => row.used_by)
}

/** What the places in `mediaUsage` are called, and which product a variant belongs to, so that a person can go there. */
export async function describeUsage(ctx: ReviewContext, usedBy: string[]) {
  const ids = (prefix: ReferencePrefix) => usedBy.flatMap(reference => parseReference(prefix, reference) ?? [])
  const list = (prefix: ReferencePrefix) => sql.join([0, ...ids(prefix)].map(id => sql`${id}`), sql`, `)
  const { rows } = await ctx.db.execute<{ reference: string, product: string | null, title: Translated }>(sql`
    select 'P-' || id as reference, 'P-' || id as product, title from products where id in (${list('P')})
    union all select 'V-' || v.id, 'P-' || p.id, p.title from variants v join products p on p.id = v.product_id where v.id in (${list('V')})
    union all select 'C-' || id, null, name from categories where id in (${list('C')})`)
  return usedBy.map((reference) => {
    const row = rows.find(item => item.reference === reference)
    return { reference, product: row?.product ?? null, title: row?.title ?? null }
  })
}
