/** OKLCH color math. L is 0 to 1, C from 0, H in degrees. https://bottosson.github.io/posts/oklab/ */
export interface Oklch { l: number, c: number, h: number }

type Rgb = [number, number, number]

const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const toGamma = (value: number) => value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055

function hexToLinear(hex: string): Rgb {
  const number = Number.parseInt(hex.slice(1), 16)
  return [number >> 16, (number >> 8) & 255, number & 255].map(channel => toLinear(channel / 255)) as Rgb
}

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToLinear(hex)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: lightness, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360 }
}

function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const a = c * Math.cos(h * Math.PI / 180)
  const b = c * Math.sin(h * Math.PI / 180)
  const ll = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const ss = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
  ]
}

const inGamut = (rgb: Rgb) => rgb.every(channel => channel >= -0.0001 && channel <= 1.0001)

/** The nearest displayable color with the same lightness and hue: chroma is reduced until it fits. */
export function oklchToHex(color: Oklch): string {
  if (color.l <= 0) return '#000000'
  if (color.l >= 1) return '#ffffff'
  let rgb = oklchToLinear(color)
  if (!inGamut(rgb)) {
    let low = 0
    let high = color.c
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2
      if (inGamut(oklchToLinear({ ...color, c: middle }))) low = middle
      else high = middle
    }
    rgb = oklchToLinear({ ...color, c: low })
  }
  return '#' + rgb
    .map(channel => Math.round(toGamma(Math.min(1, Math.max(0, channel))) * 255).toString(16).padStart(2, '0'))
    .join('')
}

function luminance(hex: string): number {
  const [r, g, b] = hexToLinear(hex)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2 contrast ratio, 1 to 21, of the colors as they will be displayed. */
export function contrast(first: string, second: string): number {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
