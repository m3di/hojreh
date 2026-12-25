import { z } from 'zod'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { settingsDocument } from '../../../shared/settings'
import { PAGE_IDS } from '../../../shared/theme/schema'
import { settings } from '../../db/schema'
import { readerFor } from '../catalog/storefront'
import { defineOperation } from '../define'
import { readDocumentRow } from '../document-row'
import { noInput } from '../inputs'
import { readPublishedTheme } from '../theme'
import { productNotes, publicVariants } from './links'
import { getContentPage } from './pages'
import { resolveSections } from './sections'
import { getSitemap } from './sitemap'

/** What every storefront page needs. It all reaches the browser. */
export const getShop = defineOperation({
  name: 'storefront.get-shop',
  description: 'Public settings with the live style and variants.',
  kind: 'read',
  input: noInput,
  permission: 'public',
  risk: 'direct',
  async run(ctx) {
    const { doc } = await readDocumentRow(ctx, settings, settingsDocument)
    const { version, theme } = await readPublishedTheme(ctx)
    return { settings: doc, themeVersion: version, style: theme.style, ...await publicVariants(ctx, theme.variants, doc.languages), preview: false }
  },
})

export const getPage = defineOperation({
  name: 'storefront.get-page',
  description: 'The visible sections of a published page, with the products, categories and media they show.',
  kind: 'read',
  input: z.strictObject({ page: z.enum(PAGE_IDS), language: z.enum(LANGUAGE_CODES).optional() }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { page, language }) {
    const { theme } = await readPublishedTheme(ctx)
    return { sections: await resolveSections(ctx, await readerFor(ctx, language), theme.composition[page].sections, { keepEmpty: false }) }
  },
})

export const getProductNotes = defineOperation({
  name: 'storefront.get-product-notes',
  description: 'The facts and texts of the live theme that stand on every product page.',
  kind: 'read',
  input: z.strictObject({ language: z.enum(LANGUAGE_CODES) }),
  permission: 'public',
  risk: 'direct',
  run: async (ctx, { language }) => productNotes((await readPublishedTheme(ctx)).theme.variants, await readerFor(ctx, language)),
})

export const storefrontOperations = [getShop, getPage, getProductNotes, getContentPage, getSitemap] as const
