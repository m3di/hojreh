import { z } from 'zod'
import { settingsDocument } from '../../../shared/settings'
import { PAGE_IDS } from '../../../shared/theme/schema'
import { settings } from '../../db/schema'
import { defineOperation } from '../define'
import { readDocumentRow } from '../document-row'
import { noInput } from '../inputs'
import { readPublishedTheme } from '../theme'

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
    return { settings: doc, themeVersion: version, style: theme.style, variants: theme.variants, preview: false }
  },
})

export const getPage = defineOperation({
  name: 'storefront.get-page',
  description: 'The visible sections of a published page.',
  kind: 'read',
  input: z.strictObject({ page: z.enum(PAGE_IDS) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { page }) {
    const { theme } = await readPublishedTheme(ctx)
    return { sections: theme.composition[page].sections.filter(section => !section.hidden) }
  },
})

export const storefrontOperations = [getShop, getPage] as const
