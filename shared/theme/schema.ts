import { z } from 'zod'
import { sections } from '../../app/sections'
import { translatedText } from '../translated'
import { links } from './parts'
import { COLOR_ROLES } from './palette'
import type { DocumentDefinition } from '../documents'

const hexColor = z.string()
  .regex(/^#[0-9a-f]{6}$/i, 'Use a six-digit hex color such as #1a6b5c')
  .transform(value => value.toLowerCase())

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
  mobileBar: z.enum(['none', 'tabs']).default('none')
    .describe('tabs: on phones, a bar fixed to the bottom with home, categories, search and all products'),
  productCard: z.enum(['plain', 'framed']).default('plain')
    .describe('plain: photo with text under it. framed: photo and text together on a raised card'),
  productPage: z.enum(['split', 'stacked']).default('split')
    .describe('On wide screens. split: photos beside the details. stacked: a wide row of photos above the details'),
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
