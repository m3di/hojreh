import { z } from 'zod'
import { sections } from '../../app/sections'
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
    heading: z.enum(FONT_CHOICES).default('estedad'),
  }).prefault({}),
  radius: z.enum(['none', 'small', 'medium', 'large']).default('medium'),
  density: z.enum(['compact', 'regular', 'spacious']).default('regular'),
  shadows: z.enum(['none', 'soft', 'strong']).default('soft'),
  buttons: z.enum(['solid', 'outline']).default('solid'),
  imageRatio: z.enum(['square', 'portrait', 'landscape']).default('square'),
})

export const headerOptions = z.strictObject({
  height: z.enum(['compact', 'regular', 'tall']).default('regular'),
  menuButton: z.enum(['before-brand', 'after-brand', 'end', 'none']).default('before-brand')
    .describe('Where the button that opens the menu drawer sits'),
  categories: z.enum(['menu', 'inline', 'strip']).default('menu')
    .describe('menu: in the drawer only; inline: in the header row; strip: a row under the header'),
  sticky: z.boolean().default(true),
})

const variants = z.strictObject({
  header: headerOptions.refine(
    header => header.menuButton !== 'none' || header.categories !== 'menu',
    'Categories shown in the menu need a menu button: set menuButton to another place, or categories to inline or strip',
  ).prefault({}),
  footer: z.enum(['simple', 'columns']).default('simple'),
  productCard: z.enum(['plain', 'framed']).default('plain'),
  productPage: z.enum(['split', 'stacked']).default('split'),
  categoryPage: z.enum(['grid', 'list']).default('grid'),
  basket: z.enum(['drawer', 'page']).default('drawer'),
})

type Instances<List extends readonly { instance: unknown }[]> = { -readonly [Index in keyof List]: List[Index]['instance'] }
const section = z.discriminatedUnion('type', sections.map(item => item.instance) as unknown as Instances<typeof sections>)

const page = z.strictObject({
  sections: z.array(section).max(40).default([])
    .refine(list => new Set(list.map(item => item.id)).size === list.length, 'Two sections have the same id'),
})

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
