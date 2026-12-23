import { loadSharp } from '../media/sharp'

/** Simple pictures for demo products, drawn here from shapes so that no photo or its license is needed. */
const SIZE = 800

type Color = [red: number, green: number, blue: number]

/** Distance from a point to the edge of a shape, negative inside. The picture spans -1 to 1 both ways, y down. */
type Shape = (x: number, y: number) => number

const circle = (cx: number, cy: number, radius: number): Shape => (x, y) => Math.hypot(x - cx, y - cy) - radius

const box = (cx: number, cy: number, width: number, height: number, corner = 0.02): Shape => (x, y) => {
  const dx = Math.abs(x - cx) - width / 2 + corner
  const dy = Math.abs(y - cy) - height / 2 + corner
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - corner
}

const ring = (cx: number, cy: number, radius: number, thickness: number): Shape => (x, y) =>
  Math.abs(Math.hypot(x - cx, y - cy) - radius) - thickness / 2

/** The part of a shape below a height. */
const below = (shape: Shape, top: number): Shape => (x, y) => Math.max(shape(x, y), top - y)

const color = (hex: string): Color => [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16)) as Color
const shade = (base: Color, factor: number): Color => base.map(value => Math.min(255, value * factor)) as Color

const BACKGROUND = color('#efece6')

/** What to draw for each kind of product, back to front, in its main color. */
const DRAWINGS = {
  mug: main => [
    [ring(0.42, 0.05, 0.22, 0.09), shade(main, 0.85)], [box(0, 0.05, 0.85, 0.9, 0.12), main], [box(0, -0.34, 0.75, 0.05, 0.025), shade(main, 0.7)],
  ],
  bowl: main => [[below(circle(0, -0.1, 0.65), -0.1), main], [box(0, -0.1, 1.34, 0.07, 0.035), shade(main, 0.8)], [box(0, 0.56, 0.45, 0.08), shade(main, 0.7)]],
  plate: main => [[circle(0, 0, 0.7), main], [circle(0, 0, 0.48), shade(main, 0.93)], [ring(0, 0, 0.62, 0.02), shade(main, 0.75)]],
  lamp: main => [
    // The cream box cuts the round shade off at the bottom.
    [below(circle(0, -0.02, 0.52), -0.45), main], [box(0, 0.35, 1.2, 0.44, 0), BACKGROUND],
    [box(0, 0.32, 0.06, 0.64), color('#6b5b4b')], [box(0, 0.66, 0.5, 0.08, 0.04), color('#6b5b4b')],
  ],
  candle: main => [[box(0, 0.25, 0.5, 0.8, 0.04), main], [box(0, -0.2, 0.02, 0.14), color('#333333')], [circle(0, -0.34, 0.08), color('#f2a93b')], [box(0, 0.3, 0.5, 0.26, 0), shade(main, 0.85)]],
  notebook: main => [[box(0.03, 0.03, 0.95, 1.25, 0.05), color('#ffffff')], [box(0, 0, 0.95, 1.25, 0.05), main], [box(-0.4, 0, 0.08, 1.25), shade(main, 0.75)], [box(0.08, -0.3, 0.5, 0.18), shade(main, 1.25)]],
  pencils: main => [-0.3, 0, 0.3].flatMap((x, index) => {
    const own = shade(main, 0.7 + index * 0.25)
    return [[box(x, 0.1, 0.16, 1.1, 0.01), own], [box(x, -0.52, 0.09, 0.16, 0.04), color('#e3c9a0')], [box(x, 0.62, 0.16, 0.1, 0.02), color('#d98a8a')]] as [Shape, Color][]
  }),
  clock: main => [[circle(0, 0, 0.68), main], [circle(0, 0, 0.57), color('#fbfaf7')], [box(0, -0.18, 0.05, 0.4), color('#333333')], [box(0.15, 0, 0.34, 0.05), color('#333333')], [circle(0, 0, 0.05), main]],
  cushion: main => [[box(0, 0, 1.2, 1.1, 0.3), main], [box(0, 0, 1.0, 0.9, 0.22), shade(main, 1.08)], [box(0, 0, 0.94, 0.84, 0.2), main]],
} satisfies Record<string, (main: Color) => [Shape, Color][]>

export type Drawing = keyof typeof DRAWINGS

/** A square PNG of one product on a soft background. */
export async function drawProduct(drawing: Drawing, hex: string): Promise<Buffer> {
  const layers = DRAWINGS[drawing](color(hex)) as [Shape, Color][]
  const pixels = Buffer.alloc(SIZE * SIZE * 3)
  for (let row = 0, offset = 0; row < SIZE; row++) {
    const y = row / SIZE * 2 - 1
    for (let column = 0; column < SIZE; column++, offset += 3) {
      const x = column / SIZE * 2 - 1
      let [red, green, blue] = BACKGROUND
      for (const [shape, [r, g, b]] of layers) {
        // Edges fade over about one pixel.
        const cover = Math.min(1, Math.max(0, 0.5 - shape(x, y) * SIZE / 2))
        red += (r - red) * cover
        green += (g - green) * cover
        blue += (b - blue) * cover
      }
      pixels[offset] = red
      pixels[offset + 1] = green
      pixels[offset + 2] = blue
    }
  }
  const sharp = await loadSharp()
  return sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toBuffer()
}
