import { describe, expect, it } from 'vitest'
import { contrast, hexToOklch, oklchToHex } from '../../shared/theme/color'
import { COLOR_ROLES, CONTRAST_PAIRS, generatePalette } from '../../shared/theme/palette'
import type { PaletteInput, RoleColors } from '../../shared/theme/palette'

const input = (values: Partial<PaletteInput>): PaletteInput => ({
  brand: '#1a6b5c', accent: null, neutral: 'neutral', overrides: { light: {}, dark: {} }, ...values,
})

function expectReadable(palette: ReturnType<typeof generatePalette>, label: string) {
  for (const mode of ['light', 'dark'] as const) {
    const colors = palette[mode]
    for (const [color, background, minimum] of CONTRAST_PAIRS) {
      const ratio = contrast(colors[color], colors[background])
      if (ratio < minimum) expect.fail(`${label} ${mode}: ${color} on ${background} is ${ratio.toFixed(2)}, needs ${minimum}`)
    }
  }
}

/** Repeatable, so a failure can be looked at again. */
function randomColors(seed: number) {
  let state = seed
  const next = () => (state = (state * 1103515245 + 12345) & 0x7FFFFFFF)
  return () => '#' + (next() >> 7 & 0xFFFFFF).toString(16).padStart(6, '0')
}

describe('colors', () => {
  it('matches known contrast ratios', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
  })

  it('returns to the same color through OKLCH', () => {
    for (const hex of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#1a6b5c', '#808080']) {
      expect(oklchToHex(hexToOklch(hex))).toBe(hex)
    }
  })
})

describe('palette', () => {
  it('meets every contrast rule across the color cube', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff']
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const brand = `#${r}${g}${b}`
      expectReadable(generatePalette(input({ brand, neutral: 'brand' })), brand)
    }
  })

  it('meets every contrast rule with random brands, accents and overrides', () => {
    const color = randomColors(42)
    for (let round = 0; round < 300; round++) {
      const overrides = () => Object.fromEntries(
        COLOR_ROLES.filter((_, index) => (round + index) % 3 === 0).map(role => [role, color()]),
      ) as Partial<RoleColors>
      const values = input({ brand: color(), accent: color(), neutral: 'warm', overrides: { light: overrides(), dark: overrides() } })
      expectReadable(generatePalette(values), JSON.stringify(values))
    }
  })

  it('keeps a readable brand color as it is and says nothing', () => {
    const palette = generatePalette(input({ brand: '#1a6b5c' }))
    expect(palette.light.primary).toBe('#1a6b5c')
    expect(palette.adjustments.filter(change => change.mode === 'light')).toEqual([])
  })

  it('reports a brand color that cannot be used as text', () => {
    const palette = generatePalette(input({ brand: '#ffd400' }))
    const change = palette.adjustments.find(item => item.mode === 'light' && item.role === 'primary-text')
    expect(change).toMatchObject({ requested: '#ffd400', used: palette.light['primary-text'], minimum: 4.5 })
    expect(palette.light.primary).toBe('#ffd400')
    expect(palette.light['on-primary']).toBe('#000000')
  })

  it('applies an override in its own mode only, and adjusts it when unreadable', () => {
    const palette = generatePalette(input({ overrides: { light: { text: '#eeeeee', border: '#ff0000' }, dark: {} } }))
    const plain = generatePalette(input({}))
    expect(palette.light.border).toBe('#ff0000')
    expect(palette.dark).toEqual(plain.dark)
    expect(palette.light.text).not.toBe('#eeeeee')
    expect(palette.adjustments).toContainEqual(expect.objectContaining({ mode: 'light', role: 'text', requested: '#eeeeee' }))
  })
})
