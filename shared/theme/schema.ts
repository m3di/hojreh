import { z } from 'zod'
import { sections } from '../../app/sections'
import { translatedText } from '../translated'
import { BADGE_ICONS, folds, hexColor, links, seals } from './parts'
import { COLOR_ROLES } from './palette'
import type { DocumentDefinition } from '../documents'

const roleOverrides = z.partialRecord(z.enum(COLOR_ROLES), hexColor)

export const FONT_CHOICES = ['estedad', 'mikhak', 'system'] as const

const style = z.strictObject({
  mode: z.enum(['light', 'dark', 'system']).default('system')
    .describe('system follows the visitor\'s device and shows a toggle'),
  palette: z.strictObject({
    brand: hexColor.default('#1a6b5c').describe('Light and dark colors are generated from this one'),
    accent: hexColor.nullable().default(null).describe('Second color; null uses the brand color'),
    neutral: z.enum(['neutral', 'warm', 'cool', 'brand']).default('neutral').describe('Tint of greys and surfaces'),
    overrides: z.strictObject({
      light: roleOverrides.default({}),
      dark: roleOverrides.default({}),
    }).prefault({}).describe('Exact colors for single roles. Unreadable ones are adjusted and reported'),
  }).prefault({}),
  fonts: z.strictObject({
    body: z.enum(FONT_CHOICES).default('estedad'),
    heading: z.enum(FONT_CHOICES).default('estedad')
      .describe('estedad: clean, for any shop. mikhak: hand-drawn and friendly. system: whatever the device has, nothing to load'),
    headingSize: z.enum(['regular', 'large']).default('regular').describe('large: big, heavy headings'),
  }).prefault({}),
  radius: z.enum(['none', 'small', 'medium', 'large']).default('medium').describe('Roundness of photos, cards, fields and buttons'),
  density: z.enum(['compact', 'regular', 'spacious']).default('regular')
    .describe('Space between things, and products in a row on a wide screen: 5, 4 or 3'),
  shadows: z.enum(['none', 'soft', 'strong']).default('soft').describe('Under product photos, cards, tiles and the header'),
  buttons: z.enum(['solid', 'outline']).default('solid').describe('Main buttons filled with the brand color, or only outlined in it'),
  buttonShape: z.enum(['theme', 'pill']).default('theme').describe('theme: as round as radius. pill: fully round ends'),
  imageRatio: z.enum(['square', 'portrait', 'landscape']).default('square')
    .describe('Shape of product photos in lists and on the product page. Photos are cropped to it, never stretched'),
  bandEdge: z.enum(['straight', 'scallop']).default('straight')
    .describe('Lower edge of every colored band from edge to edge: heroes, page heads and all sections with a tone that fill the width. '
      + 'straight, or scallop: a row of half circles'),
})

export const headerOptions = z.strictObject({
  height: z.enum(['compact', 'regular', 'tall']).default('regular').describe('compact is the slimmest'),
  menuButton: z.enum(['before-brand', 'after-brand', 'end', 'none']).default('before-brand')
    .describe('Where the button that opens the menu drawer sits'),
  menuLabel: z.boolean().default(false).describe('Write the word Categories beside the icon of the menu button. Phones show only the icon'),
  categories: z.enum(['menu', 'inline', 'strip']).default('menu')
    .describe('menu: in the drawer only; inline: in the header row; strip: a row under the header'),
  phoneMenuButton: z.boolean().default(true)
    .describe('false hides the menu button on phones while mobileBar is tabs, whose Categories opens the same menu'),
  modeButton: z.boolean().default(false).describe('A button that switches between light and dark. Only while style.mode is system'),
  sticky: z.boolean().default(true).describe('Whether the header stays visible while scrolling'),
})

const variants = z.strictObject({
  header: headerOptions.refine(
    header => header.menuButton !== 'none' || header.categories !== 'menu',
    'Categories shown in the menu need a menu button: set menuButton to another place, or categories to inline or strip',
  ).prefault({}),
  footer: z.enum(['simple', 'columns']).default('simple')
    .describe('simple: one centered block. columns: the shop with footerText, its categories and its pages side by side'),
  footerText: translatedText(400).default({}).describe('A sentence or two about the shop under its name in the footer'),
  headerLinks: links(8).describe('Links in the header after the categories, in this order. On phones they stand in the menu, or in the row of categories'),
  footerLinks: links(16).describe('Links in the footer, in this order, such as About, Contact, Shipping and Returns'),
  footerColumns: z.array(z.strictObject({
    title: translatedText(60).default({}).describe('Heading of the column, per language'),
    links: links(10),
  })).max(4).default([]).describe('Your own columns of links in the footer, in place of its categories and shop pages. Empty keeps those'),
  footerSeals: seals,
  mobileBar: z.enum(['none', 'tabs']).default('none')
    .describe('tabs: on phones, a bar fixed to the bottom with home, categories, search and all products'),
  productCard: z.enum(['plain', 'framed']).default('plain')
    .describe('plain: photo with text under it. framed: photo and text together on a raised card'),
  cardButton: z.enum(['full', 'round']).default('full')
    .describe('Button that adds a product to the basket. full: a wide one with text under the price. round: a small one with a plus beside the price'),
  newBadgeDays: z.int().min(0).max(365).default(0)
    .describe('Mark products as new on their cards for this many days after they were first published. 0 for never. Right after an import that is every product, so wait before switching it on'),
  productPage: z.enum(['split', 'stacked']).default('split')
    .describe('On wide screens. split: photos beside the details. stacked: a wide row of photos above the details'),
  productFacts: z.array(z.strictObject({
    icon: z.enum(BADGE_ICONS),
    text: translatedText(160).default({}).describe('One line, per language, such as { "en": "Sent within two working days" }'),
  })).max(6).default([]).describe('Short facts under the basket button on every product page. Only what the shop really offers'),
  productBlocks: folds(6).describe('Texts for every product page that open on a tap, such as the conditions for returns'),
  categoryPage: z.enum(['grid', 'list']).default('grid')
    .describe('grid: cards in columns. list: one product per row, with its short text'),
  pageHead: z.enum(['plain', 'band']).default('plain')
    .describe('Title of category pages on the page itself, or on a full-width band in the soft accent color'),
  basket: z.enum(['drawer', 'page']).default('drawer').describe('drawer: adding something opens the basket at the side of the page. page: it only says so, and the basket has a page of its own'),
})

type Instances<List extends readonly { instance: unknown }[]> = { -readonly [Index in keyof List]: List[Index]['instance'] }
const section = z.discriminatedUnion('type', sections.map(item => item.instance) as unknown as Instances<typeof sections>)

export const sectionList = z.array(section).max(40).default([])
  .refine(list => new Set(list.map(item => item.id)).size === list.length, 'Two sections have the same id')

const page = z.strictObject({ sections: sectionList })

const composition = z.strictObject({
  home: page.prefault({}),
})

/** The whole theme: style, variants and composition. Unknown keys are rejected everywhere. */
export const themeSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  style: style.prefault({}),
  variants: variants.prefault({}),
  composition: composition.prefault({}),
})

export type Theme = z.output<typeof themeSchema>
export type ThemeStyle = Theme['style']
export type ThemeVariants = Theme['variants']
export type PageId = keyof Theme['composition']
export type SectionInstance = Theme['composition'][PageId]['sections'][number]

export const PAGE_IDS = Object.keys(composition.shape) as [PageId, ...PageId[]]

export const themeDocument: DocumentDefinition<typeof themeSchema> = {
  name: 'theme',
  version: 1,
  schema: themeSchema,
  migrations: {},
}

export const THEME_PARTS = ['style', 'variants', 'sections'] as const

const partSchemas = { style, variants, sections: section }

/** For MCP and generated forms. Describes what may be sent, so defaults are optional. */
export function themeJsonSchema(part?: typeof THEME_PARTS[number]) {
  return z.toJSONSchema(part ? partSchemas[part] : themeSchema, { io: 'input' })
}
