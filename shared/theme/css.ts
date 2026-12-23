import { COLOR_ROLES, generatePalette } from './palette'
import type { RoleColors } from './palette'
import { themeSchema } from './schema'
import type { FONT_CHOICES, ThemeStyle } from './schema'

/** The look of a new shop, and of the panel always. */
export const DEFAULT_THEME_STYLE: ThemeStyle = themeSchema.parse({}).style

const FONTS: Record<typeof FONT_CHOICES[number], string> = {
  estedad: 'Estedad, "Estedad Latin", system-ui, sans-serif',
  mikhak: 'Mikhak, Estedad, system-ui, sans-serif',
  system: 'system-ui, sans-serif',
}

const RADIUS = { none: '0', small: '4px', medium: '10px', large: '20px' }
const DENSITY = { compact: '0.8', regular: '1', spacious: '1.25' }
const IMAGE_RATIO = { square: '1 / 1', portrait: '4 / 5', landscape: '4 / 3' }
const SHADOWS = {
  none: ['none', 'none'],
  soft: ['0 1px 3px rgb(0 0 0 / 0.08)', '0 8px 24px rgb(0 0 0 / 0.1)'],
  strong: ['0 2px 6px rgb(0 0 0 / 0.18)', '0 14px 36px rgb(0 0 0 / 0.24)'],
}

const colorVariables = (colors: RoleColors) => COLOR_ROLES.map(role => `--color-${role}:${colors[role]}`).join(';')

/**
 * The theme's style layer as CSS variables. `data-mode` on the root element decides light or dark, so
 * the server's first response is already right. Values come from a validated theme, never from raw text.
 */
export function themeCss(style: ThemeStyle): string {
  const palette = generatePalette(style.palette)
  const dark = `color-scheme:dark;${colorVariables(palette.dark)}`
  const [raised, floating] = SHADOWS[style.shadows]
  const base = [
    'color-scheme:light',
    colorVariables(palette.light),
    `--font-body:${FONTS[style.fonts.body]}`,
    `--font-heading:${FONTS[style.fonts.heading]}`,
    `--radius:${RADIUS[style.radius]}`,
    `--space:calc(1rem * ${DENSITY[style.density]})`,
    `--shadow-raised:${raised}`,
    `--shadow-floating:${floating}`,
    `--image-ratio:${IMAGE_RATIO[style.imageRatio]}`,
  ].join(';')
  return `:root{${base}}:root[data-mode=dark]{${dark}}`
    + `@media(prefers-color-scheme:dark){:root[data-mode=system]{${dark}}}`
}
