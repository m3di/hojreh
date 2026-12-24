import { asc, count, eq, inArray, isNotNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Language } from '../../../shared/languages'
import { readDocument } from '../../../shared/documents'
import { pageDocument } from '../../../shared/pages'
import { categoryPath, contentPath, homePath, productPath, productsPath } from '../../../shared/paths'
import { pickTranslation } from '../../../shared/translated'
import { pages, productMedia, products } from '../../db/schema'
import { slugsIn } from '../catalog/listing'
import { readerFor } from '../catalog/storefront'
import { loadTree, withDescendants } from '../catalog/tree'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { loadMedia, publicMedia } from '../media/view'

/** Products in one file. With every language, picture and video this stays well below the limit of 50 MB. */
export const SITEMAP_SIZE = 1000

export interface SitemapEntry {
  /** The same page in each language. */
  paths: Partial<Record<Language, string>>
  changedAt: Date | null
  images: string[]
  videos: { url: string, thumbnail: string, title: string, description: string, durationMs: number | null }[]
}

export const getSitemap = defineOperation({
  name: 'storefront.get-sitemap',
  description: 'The public pages for search engines: part 0 has the main pages, categories and the shop\'s own pages, the others products.',
  kind: 'read',
  input: z.strictObject({ part: z.int().min(0).max(100_000).optional().describe('Left out: only how many parts there are') }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { part }) {
    const active = eq(products.status, 'active')
    const [total] = await ctx.db.select({ count: count() }).from(products).where(active)
    const parts = 1 + Math.ceil(total!.count / SITEMAP_SIZE)
    if (part === undefined || part >= parts) return { parts, entries: [] }
    return { parts, entries: part === 0 ? await mainPages(ctx) : await productPages(ctx, part - 1) }
  },
})

async function mainPages(ctx: OperationContext): Promise<SitemapEntry[]> {
  const reader = await readerFor(ctx)
  const inEach = (path: (language: Language) => string) => Object.fromEntries(reader.enabled.map(language => [language, path(language)]))
  const plain = { changedAt: null, images: [], videos: [] }
  const shown = (await loadTree(ctx)).roots.flatMap(withDescendants).filter(node => node.shown)
  const own = await ctx.db.select({ published: pages.published, publishedAt: pages.publishedAt }).from(pages).where(isNotNull(pages.published)).orderBy(asc(pages.id))
  return [
    { ...plain, paths: inEach(homePath) },
    { ...plain, paths: inEach(productsPath) },
    ...shown.map(({ row }) => {
      const slugs = slugsIn(row.slug, reader)
      return { ...plain, paths: inEach(language => categoryPath(language, slugs[language]!)), changedAt: row.updatedAt }
    }),
    ...own.map(({ published, publishedAt }) => {
      const slugs = slugsIn(readDocument(pageDocument, published).slug, reader)
      return { ...plain, paths: inEach(language => contentPath(language, slugs[language]!)), changedAt: publishedAt }
    }),
  ]
}

async function productPages(ctx: OperationContext, page: number): Promise<SitemapEntry[]> {
  const reader = await readerFor(ctx)
  const rows = await ctx.db.select().from(products).where(eq(products.status, 'active'))
    .orderBy(asc(products.id)).limit(SITEMAP_SIZE).offset(page * SITEMAP_SIZE)
  if (!rows.length) return []
  const links = await ctx.db.select({ productId: productMedia.productId, mediaId: productMedia.mediaId }).from(productMedia)
    .where(inArray(productMedia.productId, rows.map(row => row.id))).orderBy(asc(productMedia.position))
  const byProduct = Map.groupBy(links, link => link.productId)
  const media = publicMedia(await loadMedia(ctx, links.map(link => link.mediaId)), reader.language, reader.fallback)
  const text = (value: Parameters<typeof pickTranslation>[0]) => pickTranslation(value, reader.language, reader.fallback)
  return rows.map((row) => {
    const items = (byProduct.get(row.id) ?? []).flatMap(link => media.item(link.mediaId) ?? [])
    const slugs = slugsIn(row.slug, reader)
    return {
      paths: Object.fromEntries(reader.enabled.map(language => [language, productPath(language, slugs[language]!)])),
      changedAt: row.updatedAt,
      images: items.flatMap(item => item.kind === 'image' ? item.sources.at(-1)!.url : []),
      // Search engines need a picture for each video, so one without a poster is left out.
      videos: items.flatMap(item => item.kind === 'video' && item.poster
        ? [{ url: item.sources[0]!.url, thumbnail: item.poster.sources.at(-1)!.url, title: text(row.title), description: text(row.shortText) || text(row.title), durationMs: item.durationMs }]
        : []),
    }
  })
}
