import type { z } from 'zod'
import type { themeSchema } from './schema'

type ThemeInput = z.input<typeof themeSchema>

export interface ThemePreset {
  name: string
  /** For agents and people who choose one. */
  description: string
  style: ThemeInput['style']
  variants: ThemeInput['variants']
  /** Sections for a homepage that has none yet. They show the shop's own categories and products, so they need no texts. */
  home: NonNullable<NonNullable<ThemeInput['composition']>['home']>['sections']
}

const FIND = { fa: 'دنبال چه هستید؟', en: 'What are you looking for?' }
const NEW = { fa: 'تازه‌ها', en: 'New arrivals' }

/** Whole looks to start from. Each sets every style and variant it does not name to its default. */
export const THEME_PRESETS = {
  minimal: {
    name: 'Minimal',
    description: 'Calm: much white space, large portrait photos, no shadows or frames, square corners and a slim header.',
    style: {
      palette: { brand: '#262626', neutral: 'neutral' },
      radius: 'none', density: 'spacious', shadows: 'none', buttons: 'outline', imageRatio: 'portrait',
    },
    variants: { header: { height: 'compact', menuButton: 'before-brand' }, footer: 'simple', productPage: 'stacked' },
    home: [
      { id: 'hero-1', type: 'hero', settings: { layout: 'below', tone: 'plain', height: 'tall' } },
      { id: 'products-1', type: 'product-row', settings: { heading: NEW, count: 6 } },
      { id: 'categories-1', type: 'category-tiles', settings: { heading: FIND, size: 'large', names: 'inside' } },
    ],
  },
  bazaar: {
    name: 'Bazaar',
    description: 'Busy and warm: many framed products in a row, categories always visible under the header, pill buttons and quick tabs on phones.',
    style: {
      palette: { brand: '#b3401f', accent: '#e8a33d', neutral: 'warm' },
      radius: 'medium', density: 'compact', shadows: 'soft', buttons: 'solid', buttonShape: 'pill', imageRatio: 'square',
    },
    variants: {
      header: { height: 'compact', menuButton: 'before-brand', menuLabel: true, categories: 'strip' },
      footer: 'columns', productCard: 'framed', pageHead: 'band', mobileBar: 'tabs',
    },
    home: [
      { id: 'hero-1', type: 'hero', settings: { height: 'compact', tone: 'accent-soft', buttons: [{ label: { fa: 'دیدن همه‌ی کالاها', en: 'See all products' }, link: '/products' }] } },
      { id: 'categories-1', type: 'category-tiles', settings: { shape: 'circle', size: 'small', layout: 'scroll', tileTone: 'accent-soft' } },
      { id: 'products-1', type: 'product-row', settings: { heading: NEW, count: 10 } },
    ],
  },
  bold: {
    name: 'Bold',
    description: 'Loud: very large headings, strong color bands and shadows, round corners and a tall header.',
    style: {
      palette: { brand: '#4b2bd6', accent: '#ffcf33', neutral: 'brand' }, fonts: { headingSize: 'large' },
      radius: 'large', shadows: 'strong', buttons: 'solid', buttonShape: 'pill', imageRatio: 'square',
    },
    variants: {
      header: { height: 'tall', menuButton: 'end', categories: 'inline' }, footer: 'columns', productCard: 'framed', pageHead: 'band',
    },
    home: [
      { id: 'hero-1', type: 'hero', settings: { height: 'tall', tone: 'primary', buttons: [{ label: { fa: 'دیدن کالاها', en: 'See the products' }, link: '/products' }] } },
      { id: 'products-1', type: 'product-row', settings: { heading: NEW } },
      { id: 'categories-1', type: 'category-tiles', settings: { heading: FIND, tone: 'accent', tileTone: 'primary' } },
    ],
  },
  classic: {
    name: 'Classic',
    description: 'Friendly and soft: hand-drawn headings, scalloped edges and tiles, rounded portrait photos on warm surfaces.',
    style: {
      palette: { brand: '#5b4636', accent: '#e3b7a0', neutral: 'warm' }, fonts: { heading: 'mikhak' },
      radius: 'large', shadows: 'none', buttons: 'solid', buttonShape: 'pill', imageRatio: 'portrait', bandEdge: 'scallop',
    },
    variants: { header: { height: 'regular', menuButton: 'after-brand', menuLabel: true }, footer: 'columns', pageHead: 'band' },
    home: [
      { id: 'hero-1', type: 'hero', settings: { tone: 'accent-soft', buttons: [{ label: { fa: 'دیدن کالاها', en: 'See the products' }, link: '/products' }] } },
      { id: 'categories-1', type: 'category-tiles', settings: { heading: FIND, shape: 'scallop', tileTone: 'accent' } },
      { id: 'products-1', type: 'product-row', settings: { heading: NEW } },
    ],
  },
} satisfies Record<string, ThemePreset>

export type PresetId = keyof typeof THEME_PRESETS
export const PRESET_IDS = Object.keys(THEME_PRESETS) as [PresetId, ...PresetId[]]
