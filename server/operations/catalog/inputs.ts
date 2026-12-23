import { z } from 'zod'
import { toSlug } from '../../../shared/search'
import { translatedPatch } from '../../../shared/translated'

export const TITLE_LENGTH = 160
export const TEXT_LENGTH = 20_000

/** Rial has no smaller unit, and this is far above any price while sums stay safe integers. */
export const MAX_PRICE = 10_000_000_000_000

export const CURRENCY = 'IRR'

export const priceField = z.int().min(0).max(MAX_PRICE).describe('Whole rials (1 toman = 10 rials)')

const LANGUAGE_NOTE = 'Per language, such as {"fa": "…", "en": "…"}. Only the languages you send change; null removes one'

/** Texts that products and categories share, as they are sent to create or change one. */
export const textFields = {
  description: translatedPatch(TEXT_LENGTH).optional().describe(`Plain text; a blank line starts a new paragraph. ${LANGUAGE_NOTE}`),
  slug: translatedPatch(200).optional()
    .describe(`Last part of the page's address. Made from the title when left out. Old addresses keep redirecting. ${LANGUAGE_NOTE}`),
  seoTitle: translatedPatch(120).optional().describe(`Title for search engines, when it should differ. ${LANGUAGE_NOTE}`),
  seoDescription: translatedPatch(320).optional().describe(`Summary for search engines. ${LANGUAGE_NOTE}`),
}

export const titleField = (what: string) => translatedPatch(TITLE_LENGTH).describe(`${what}. ${LANGUAGE_NOTE}`)

export const revisionField = z.int().min(1).optional()
  .describe('The revision you read. The change is refused if someone saved in between')

/**
 * Names an option or one of its values, such as `color` or `dark-red`. The same thing must have the same key
 * in every product, because customers filter lists by it.
 */
export const optionKey = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use lowercase English letters, digits and dashes')

/** The last part of an address that a visitor followed: as it was written, and in its normal form. */
export const slugInput = z.string().min(1).max(400).transform(written => ({ written, normal: toSlug(written, 200) }))
