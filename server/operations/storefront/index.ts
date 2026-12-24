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
import { publicVariants } from './links'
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

export const storefrontOperations = [getShop, getPage, getContentPage, getSitemap] as const
