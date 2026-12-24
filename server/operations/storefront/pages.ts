import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { readDocument } from '../../../shared/documents'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { pageDocument } from '../../../shared/pages'
import { toReference } from '../../../shared/references'
import { pickTranslation } from '../../../shared/translated'
import { pages } from '../../db/schema'
import { slugInput } from '../catalog/inputs'
import { slugIn, slugsIn } from '../catalog/listing'
import type { Reader } from '../catalog/listing'
import { findSlug } from '../catalog/slugs'
import { readerFor } from '../catalog/storefront'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { resolveSections } from './sections'

/** One of the shop's own pages by its address. `draft` is only for a preview, whose link was checked. */
export async function readContentPage(ctx: OperationContext, reader: Reader, slug: z.output<typeof slugInput>, { draft }: { draft: boolean }) {
  const id = await findSlug(ctx, 'page', slug.normal)
  const [row] = id === null ? [] : await ctx.db.select().from(pages).where(eq(pages.id, id))
  const stored = draft ? row?.draft : row?.published
  if (!row || !stored) throw new OperationError('not_found', 'There is no such page.')
  const content = readDocument(pageDocument, stored)
  const current = slugIn(content.slug, reader)
  if (current !== slug.written) {
    // Browsers keep a permanent redirect. An address that waits in the draft must not get one: it leads the other way once published.
    const waiting = Object.values(readDocument(pageDocument, row.draft).slug).includes(slug.normal)
    return { type: 'redirect' as const, slug: current, permanent: !waiting }
  }
  const text = (value: typeof content.title) => pickTranslation(value, reader.language, reader.fallback)
  return {
    type: 'page' as const,
    page: {
      ref: toReference('T', row.id),
      title: text(content.title),
      slugs: slugsIn(content.slug, reader),
      seo: { title: text(content.seoTitle) || text(content.title), description: text(content.seoDescription) },
      sections: await resolveSections(ctx, reader, content.sections, { keepEmpty: draft }),
    },
  }
}

export const getContentPage = defineOperation({
  name: 'storefront.get-content-page',
  description: 'A published page of the shop\'s own, such as About, by its address. An old address gives the one to redirect to.',
  kind: 'read',
  input: z.strictObject({ language: z.enum(LANGUAGE_CODES), slug: slugInput }),
  permission: 'public',
  risk: 'direct',
  run: async (ctx, { language, slug }) => readContentPage(ctx, await readerFor(ctx, language), slug, { draft: false }),
})
