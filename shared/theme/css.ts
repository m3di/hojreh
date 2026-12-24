import { contrast } from './color'
import { COLOR_ROLES, CONTROL_CONTRAST, generatePalette } from './palette'
import type { RoleColors } from './palette'
import { themeSchema } from './schema'
import type { FONT_CHOICES, ThemeStyle } from './schema'

/** The look of a new shop, and of the panel always. */
export const DEFAULT_THEME_STYLE: ThemeStyle = themeSchema.parse({}).style

/** The lists of names are in `app/assets/fonts.css`, beside the files. */
const FONTS: Record<typeof FONT_CHOICES[number], string> = {
  estedad: 'var(--estedad)',
  mikhak: 'var(--mikhak)',
  system: 'system-ui, sans-serif',
}

const RADIUS = { none: '0', small: '4px', medium: '10px', large: '20px' }
const DENSITY = { compact: '0.8', regular: '1', spacious: '1.25' }
/** Products in a row on a wide screen. */
const COLUMNS = { compact: '5', regular: '4', spacious: '3' }
const HEADING = { regular: ['1', '700'], large: ['1.35', '850'] }
/** Main buttons as [fill, label, border]. Sections on a colored band change these for their own colors. */
const BUTTONS = {
  solid: ['var(--color-primary)', 'var(--color-on-primary)', 'var(--color-primary)'],
  outline: ['transparent', 'var(--color-primary-text)', 'var(--color-primary-text)'],
}
const IMAGE_RATIO = { square: '1 / 1', portrait: '4 / 5', landscape: '4 / 3' }
const SHADOWS = {
  none: ['none', 'none'],
  soft: ['0 1px 3px rgb(0 0 0 / 0.08)', '0 8px 24px rgb(0 0 0 / 0.1)'],
  strong: ['0 2px 6px rgb(0 0 0 / 0.18)', '0 14px 36px rgb(0 0 0 / 0.24)'],
}

const colorVariables = (colors: RoleColors) => COLOR_ROLES.map(role => `--color-${role}:${colors[role]}`).join(';')

/** The accent color where it stands out from the band, or else the color of the text. */
function nightButton(dark: RoleColors): string[] {
  const visible = contrast(dark.accent, dark['surface-sunken']) >= CONTROL_CONTRAST
  const [fill, label] = visible ? [dark.accent, dark['on-accent']] : [dark.text, dark['surface-sunken']]
  return [`--color-night-button:${fill}`, `--color-on-night-button:${label}`]
}

/**
 * The theme's style layer as CSS variables. `data-mode` on the root element decides light or dark, so
 * the server's first response is already right. Values come from a validated theme, never from raw text.
 */
export function themeCss(style: ThemeStyle): string {
  const palette = generatePalette(style.palette)
  const dark = `color-scheme:dark;${colorVariables(palette.dark)}`
  const [raised, floating] = SHADOWS[style.shadows]
  const [headingScale, headingWeight] = HEADING[style.fonts.headingSize]
  const [buttonFill, buttonLabel, buttonBorder] = BUTTONS[style.buttons]
  const base = [
    'color-scheme:light',
    colorVariables(palette.light),
    `--font-body:${FONTS[style.fonts.body]}`,
    `--font-heading:${FONTS[style.fonts.heading]}`,
    `--radius:${RADIUS[style.radius]}`,
    `--space:calc(1rem * ${DENSITY[style.density]})`,
    `--columns:${COLUMNS[style.density]}`,
    `--heading-scale:${headingScale}`,
    `--heading-weight:${headingWeight}`,
    `--button-fill:${buttonFill}`,
    `--button-label:${buttonLabel}`,
    `--button-border:${buttonBorder}`,
    `--button-radius:${style.buttonShape === 'pill' ? '99px' : 'var(--radius)'}`,
    // A band that is dark in both modes, from the dark colors, whose contrast is already checked.
    `--color-night:${palette.dark['surface-sunken']}`,
    `--color-on-night:${palette.dark.text}`,
    ...nightButton(palette.dark),
    // Paper for what is only drawn for a light ground, such as the seals of others.
    `--color-day:${palette.light['surface-raised']}`,
    `--color-on-day:${palette.light.text}`,
    `--shadow-raised:${raised}`,
    `--shadow-floating:${floating}`,
    `--image-ratio:${IMAGE_RATIO[style.imageRatio]}`,
  ].join(';')
  return `:root{${base}}:root[data-mode=dark]{${dark}}`
    + `@media(prefers-color-scheme:dark){:root[data-mode=system]{${dark}}}`
}
