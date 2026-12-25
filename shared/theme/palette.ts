import { contrast, hexToOklch, oklchToHex } from './color'
import type { Oklch } from './color'

/** `X` is a fill, `on-X` text on it, `X-text` the same hue as text on surfaces, `X-soft` a tinted fill. */
const FAMILIES = ['primary', 'accent', 'sale', 'danger', 'success'] as const
const SURFACES = ['surface', 'surface-raised', 'surface-sunken'] as const

export const COLOR_ROLES = [
  ...SURFACES, 'text', 'text-muted', 'border', 'border-control', 'focus',
  'primary', 'on-primary', 'primary-text', 'primary-soft', 'on-primary-soft',
  'accent', 'on-accent', 'accent-text', 'accent-soft', 'on-accent-soft',
  'sale', 'on-sale', 'sale-text', 'sale-soft', 'on-sale-soft',
  'danger', 'on-danger', 'danger-text', 'danger-soft', 'on-danger-soft',
  'success', 'on-success', 'success-text', 'success-soft', 'on-success-soft',
] as const

export type ColorRole = typeof COLOR_ROLES[number]
export type ColorMode = 'light' | 'dark'
export type RoleColors = Record<ColorRole, string>

export const TEXT_CONTRAST = 4.5
export const CONTROL_CONTRAST = 3
/** Keeps a filled button from vanishing into the page. Its label carries the accessible contrast. */
export const FILL_CONTRAST = 1.3

export interface PaletteInput {
  brand: string
  accent: string | null
  neutral: 'neutral' | 'warm' | 'cool' | 'brand'
  overrides: Record<ColorMode, Partial<RoleColors>>
}

/** A color the admin chose that had to move to stay readable. */
export interface Adjustment {
  mode: ColorMode
  role: ColorRole
  against: ColorRole
  requested: string
  used: string
  minimum: number
}

export interface Palette {
  light: RoleColors
  dark: RoleColors
  adjustments: Adjustment[]
}

/** Every pair the generator guarantees, as [color, background, minimum ratio]. */
export const CONTRAST_PAIRS: [ColorRole, ColorRole, number][] = [
  ...SURFACES.flatMap((surface): [ColorRole, ColorRole, number][] => [
    ['text', surface, TEXT_CONTRAST],
    ['text-muted', surface, TEXT_CONTRAST],
    ['border-control', surface, CONTROL_CONTRAST],
    ['focus', surface, CONTROL_CONTRAST],
    ...FAMILIES.map((family): [ColorRole, ColorRole, number] => [`${family}-text`, surface, TEXT_CONTRAST]),
  ]),
  ...FAMILIES.flatMap((family): [ColorRole, ColorRole, number][] => [
    [family, 'surface', FILL_CONTRAST],
    [`on-${family}`, family, TEXT_CONTRAST],
    [`on-${family}-soft`, `${family}-soft`, TEXT_CONTRAST],
  ]),
]

const NEUTRALS = { neutral: { c: 0, h: 0 }, warm: { c: 0.008, h: 70 }, cool: { c: 0.01, h: 250 } }

const LIGHTNESS = {
  light: { 'surface': 0.99, 'surface-raised': 1, 'surface-sunken': 0.965, 'text': 0.22, 'text-muted': 0.48, 'border': 0.9, 'border-control': 0.62 },
  dark: { 'surface': 0.18, 'surface-raised': 0.22, 'surface-sunken': 0.15, 'text': 0.94, 'text-muted': 0.72, 'border': 0.3, 'border-control': 0.56 },
}

const STATUS_COLORS = {
  light: { sale: { l: 0.52, c: 0.2, h: 22 }, danger: { l: 0.5, c: 0.2, h: 28 }, success: { l: 0.5, c: 0.13, h: 150 } },
  dark: { sale: { l: 0.7, c: 0.17, h: 22 }, danger: { l: 0.68, c: 0.18, h: 28 }, success: { l: 0.72, c: 0.15, h: 150 } },
}

/** Black or white, whichever reads better on the color. One of them always reaches 4.58. */
function poleFor(background: string): 0 | 1 {
  return contrast('#ffffff', background) >= contrast('#000000', background) ? 1 : 0
}

/** Changes lightness towards black (0) or white (1) in small steps until the test passes. */
function shift(hex: string, towards: 0 | 1, passes: (hex: string) => boolean): string {
  if (passes(hex)) return hex
  const color = hexToOklch(hex)
  const step = towards === 1 ? 0.005 : -0.005
  for (let l = color.l + step; l > 0 && l < 1; l += step) {
    const candidate = oklchToHex({ ...color, l })
    if (passes(candidate)) return candidate
  }
  return towards === 1 ? '#ffffff' : '#000000'
}

function generateMode(input: PaletteInput, mode: ColorMode, adjustments: Adjustment[]): RoleColors {
  const colors = {} as RoleColors
  const overrides = input.overrides[mode]
  const brand = hexToOklch(input.brand)
  const tint = input.neutral === 'brand' ? { c: Math.min(brand.c, 0.012), h: brand.h } : NEUTRALS[input.neutral]
  const soften = (color: Oklch) => oklchToHex({
    ...color, l: mode === 'light' ? 0.95 : 0.28, c: Math.min(color.c, mode === 'light' ? 0.035 : 0.06),
  })

  /** Sets a role, moving it if a pair fails, and reports the move when the color came from the admin. */
  function set(role: ColorRole, generated: string, chosen: boolean, checks: { against: ColorRole[], minimum: number, towards: 0 | 1 } | null) {
    const requested = overrides[role] ?? generated
    if (!checks) {
      colors[role] = requested
      return
    }
    const fails = (hex: string) => checks.against.find(other => contrast(hex, colors[other]) < checks.minimum)
    const against = fails(requested)
    const used = against ? shift(requested, checks.towards, hex => !fails(hex)) : requested
    colors[role] = used
    if (against && (chosen || overrides[role])) {
      adjustments.push({ mode, role, against, requested, used, minimum: checks.minimum })
    }
  }

  const gray = (role: keyof typeof LIGHTNESS.light) => oklchToHex({ l: LIGHTNESS[mode][role], ...tint })

  set('surface', gray('surface'), false, null)
  const ink = poleFor(colors.surface)
  // All surfaces must take the same ink, or no single text color could be readable on them.
  const inkColor = ink === 1 ? '#ffffff' : '#000000'
  for (const role of ['surface-raised', 'surface-sunken'] as const) {
    const requested = overrides[role] ?? gray(role)
    const used = shift(requested, ink === 1 ? 0 : 1, hex => contrast(inkColor, hex) >= TEXT_CONTRAST)
    colors[role] = used
    if (used !== requested && overrides[role]) {
      adjustments.push({ mode, role, against: 'text', requested, used, minimum: TEXT_CONTRAST })
    }
  }

  const onSurfaces = (minimum: number) => ({ against: [...SURFACES], minimum, towards: ink })
  set('text', gray('text'), false, onSurfaces(TEXT_CONTRAST))
  set('text-muted', gray('text-muted'), false, onSurfaces(TEXT_CONTRAST))
  set('border', gray('border'), false, null)
  set('border-control', gray('border-control'), false, onSurfaces(CONTROL_CONTRAST))

  const sources: Record<typeof FAMILIES[number], string> = {
    primary: input.brand,
    accent: input.accent ?? input.brand,
    sale: oklchToHex(STATUS_COLORS[mode].sale),
    danger: oklchToHex(STATUS_COLORS[mode].danger),
    success: oklchToHex(STATUS_COLORS[mode].success),
  }
  for (const family of FAMILIES) {
    const chosen = family === 'primary' || (family === 'accent' && input.accent !== null)
    const source = sources[family]
    set(family, source, chosen, { against: ['surface'], minimum: FILL_CONTRAST, towards: ink })

    const onFill = contrast('#ffffff', colors[family]) >= TEXT_CONTRAST ? 1 : poleFor(colors[family])
    set(`on-${family}`, onFill === 1 ? '#ffffff' : '#000000', false, { against: [family], minimum: TEXT_CONTRAST, towards: onFill })
    set(`${family}-text`, source, chosen, onSurfaces(TEXT_CONTRAST))

    const hue = hexToOklch(colors[family])
    set(`${family}-soft`, soften(hue), false, null)
    const onSoft = poleFor(colors[`${family}-soft`])
    set(`on-${family}-soft`, oklchToHex({ ...hue, l: onSoft === 1 ? 0.88 : 0.36 }), false, { against: [`${family}-soft`], minimum: TEXT_CONTRAST, towards: onSoft })
  }
  set('focus', colors['primary-text'], false, onSurfaces(CONTROL_CONTRAST))
  return colors
}

/** Builds the light and dark roles from the admin's few choices. All CONTRAST_PAIRS hold in the result. */
export function generatePalette(input: PaletteInput): Palette {
  const adjustments: Adjustment[] = []
  const light = generateMode(input, 'light', adjustments)
  const dark = generateMode(input, 'dark', adjustments)
  return { light, dark, adjustments }
}
