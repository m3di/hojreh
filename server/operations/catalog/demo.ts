import { sql } from 'drizzle-orm'
import { parseReference } from '../../../shared/references'
import type { Translated } from '../../../shared/translated'
import { products } from '../../db/schema'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'
import { insertMedia } from '../media/insert'
import { storeMedia } from '../media/ingest'
import { insertCategory } from './categories'
import { drawProduct } from './demo-images'
import type { Drawing } from './demo-images'
import { insertProduct } from './products'

interface DemoCategory {
  key: string
  parent?: string
  name: Translated
  picture?: [Drawing, string]
}

const CATEGORIES: DemoCategory[] = [
  { key: 'home', name: { fa: 'لوازم خانه', en: 'Home' }, picture: ['cushion', '#c98f6b'] },
  { key: 'kitchen', parent: 'home', name: { fa: 'آشپزخانه', en: 'Kitchen' }, picture: ['bowl', '#6f8f7a'] },
  { key: 'mugs', parent: 'kitchen', name: { fa: 'ماگ', en: 'Mugs' } },
  { key: 'lighting', parent: 'home', name: { fa: 'روشنایی', en: 'Lighting' }, picture: ['lamp', '#d9a441'] },
  { key: 'stationery', name: { fa: 'نوشت‌افزار', en: 'Stationery' }, picture: ['notebook', '#3f6b8c'] },
]

interface DemoProduct {
  title: Translated
  text: Translated
  category: string
  drawing: Drawing
  /** One picture per color; several make a color option. */
  colors: { key: string, label: Translated, hex: string }[]
  sizes?: { key: string, label: Translated }[]
  price: number
  oldPrice?: number
  stock: number
  material: Translated
}

const COLORS = {
  green: { key: 'green', label: { fa: 'سبز', en: 'Green' }, hex: '#6f8f7a' },
  blue: { key: 'blue', label: { fa: 'آبی', en: 'Blue' }, hex: '#3f6b8c' },
  red: { key: 'red', label: { fa: 'قرمز', en: 'Red' }, hex: '#b4503f' },
  cream: { key: 'cream', label: { fa: 'کرم', en: 'Cream' }, hex: '#dcc9a6' },
  yellow: { key: 'yellow', label: { fa: 'زرد', en: 'Yellow' }, hex: '#d9a441' },
}

const CERAMIC = { fa: 'سرامیک', en: 'Ceramic' }
const PAPER = { fa: 'کاغذ', en: 'Paper' }
const COTTON = { fa: 'پنبه', en: 'Cotton' }

const PRODUCTS: DemoProduct[] = [
  { title: { fa: 'ماگ سرامیکی', en: 'Ceramic mug' }, text: { fa: 'ماگی ساده برای هر روز.', en: 'A simple mug for every day.' }, category: 'mugs', drawing: 'mug', colors: [COLORS.green, COLORS.blue, COLORS.red], price: 3_200_000, stock: 14, material: CERAMIC },
  { title: { fa: 'کاسه‌ی سالاد', en: 'Salad bowl' }, text: { fa: 'کاسه‌ای گود با لبه‌ی پهن.', en: 'A deep bowl with a wide rim.' }, category: 'kitchen', drawing: 'bowl', colors: [COLORS.cream], price: 5_400_000, oldPrice: 6_800_000, stock: 9, material: CERAMIC },
  { title: { fa: 'بشقاب غذاخوری', en: 'Dinner plate' }, text: { fa: 'بشقابی تخت برای میز شام.', en: 'A flat plate for the dinner table.' }, category: 'kitchen', drawing: 'plate', colors: [COLORS.blue], price: 2_900_000, stock: 2, material: CERAMIC },
  { title: { fa: 'چراغ رومیزی', en: 'Table lamp' }, text: { fa: 'نوری گرم برای میز کار.', en: 'A warm light for your desk.' }, category: 'lighting', drawing: 'lamp', colors: [COLORS.yellow, COLORS.green], price: 18_500_000, stock: 5, material: { fa: 'چوب و پارچه', en: 'Wood and fabric' } },
  { title: { fa: 'شمع استوانه‌ای', en: 'Pillar candle' }, text: { fa: 'شمعی بدون عطر.', en: 'A candle without scent.' }, category: 'lighting', drawing: 'candle', colors: [COLORS.cream], price: 1_100_000, stock: 0, material: { fa: 'موم', en: 'Wax' } },
  { title: { fa: 'کوسن نرم', en: 'Soft cushion' }, text: { fa: 'کوسنی برای مبل یا تخت.', en: 'A cushion for the sofa or bed.' }, category: 'home', drawing: 'cushion', colors: [COLORS.red, COLORS.green], price: 7_600_000, oldPrice: 8_900_000, stock: 11, material: COTTON },
  { title: { fa: 'ساعت دیواری', en: 'Wall clock' }, text: { fa: 'ساعتی بی‌صدا و خوانا.', en: 'A silent clock that is easy to read.' }, category: 'home', drawing: 'clock', colors: [COLORS.blue], price: 9_800_000, stock: 6, material: { fa: 'چوب', en: 'Wood' } },
  {
    title: { fa: 'دفتر یادداشت', en: 'Notebook' }, text: { fa: 'دفتری با جلد سخت و کاغذ خط‌دار.', en: 'A hardcover notebook with lined paper.' }, category: 'stationery', drawing: 'notebook', colors: [COLORS.blue, COLORS.red], price: 1_850_000, stock: 20, material: PAPER,
    sizes: [{ key: 'a5', label: { fa: 'کوچک', en: 'Small' } }, { key: 'a4', label: { fa: 'بزرگ', en: 'Large' } }],
  },
  { title: { fa: 'مداد رنگی', en: 'Colored pencils' }, text: { fa: 'سه مداد با رنگ‌های هماهنگ.', en: 'Three pencils in matching colors.' }, category: 'stationery', drawing: 'pencils', colors: [COLORS.green], price: 950_000, stock: 30, material: { fa: 'چوب', en: 'Wood' } },
]

/** Pictures are named by what they show, so that a category and a product can share one. */
const pictureName = (drawing: Drawing, hex: string) => `${drawing} ${hex}`

export const loadDemo = defineOperation({
  name: 'catalog.load-demo',
  description: 'Fills a new shop with a few sample categories and products with drawn pictures, visible at once, to try it out. '
    + 'Refused when the shop has any product, also a draft.',
  kind: 'write',
  input: noInput,
  permission: 'catalog.write',
  risk: 'direct',
  async run(ctx) {
    // Two calls at once, or one beside a new product, wait for each other here.
    await ctx.db.execute(sql`lock table ${products} in share row exclusive mode`)
    const [existing] = await ctx.db.select({ id: products.id }).from(products).limit(1)
    if (existing) throw new OperationError('conflict', 'This shop already has products, so sample data would mix with them.', { reason: 'not_empty' })

    // Drawn inside the transaction, against the rule for slow work: only here is it certain that the shop is empty,
    // and nobody else needs its products yet. It takes a few seconds, once in the life of a shop.
    const media = new Map<string, number>()
    const picture = async (drawing: Drawing, hex: string, alt: Translated) => {
      const name = pictureName(drawing, hex)
      const known = media.get(name)
      if (known) return known
      const stored = await storeMedia(once(await drawProduct(drawing, hex)), {}, ctx)
      const { id } = await insertMedia(ctx, stored, { alt, name: `demo ${name}` })
      media.set(name, id)
      return id
    }

    const categories = new Map<string, number>()
    for (const { key, parent, name, picture: drawn } of CATEGORIES) {
      const image = drawn && await picture(...drawn, name)
      const { ref } = await insertCategory(ctx, { name, image, parent: parent ? categories.get(parent) : undefined })
      categories.set(key, parseReference('C', ref)!)
    }

    for (const { title, text, category, drawing, colors, sizes, price, oldPrice, stock, material } of PRODUCTS) {
      const images = new Map<string, number>()
      for (const { key, hex, label } of colors) {
        images.set(key, await picture(drawing, hex, { fa: `${title.fa}، ${label.fa}`, en: `${title.en}, ${label.en}` }))
      }
      const withColors = colors.length > 1
      const combinations = colors.flatMap(color => (sizes ?? [null]).map((size, index) => ({ color, size, extra: index * 900_000 })))
      await insertProduct(ctx, {
        title,
        status: 'active',
        shortText: text,
        description: { fa: `${text.fa}\n\nاین یک کالای نمونه است.`, en: `${text.en}\n\nThis is a sample product.` },
        categories: [categories.get(category)!],
        media: [...images.values()],
        specifications: [{ label: { fa: 'جنس', en: 'Material' }, value: material }],
        options: [
          ...withColors ? [{ key: 'color', name: { fa: 'رنگ', en: 'Color' }, values: colors.map(({ key, label, hex }) => ({ key, label, swatch: hex })) }] : [],
          ...sizes ? [{ key: 'size', name: { fa: 'اندازه', en: 'Size' }, values: sizes }] : [],
        ],
        variants: combinations.map(({ color, size, extra }) => ({
          options: { ...withColors ? { color: color.key } : {}, ...size ? { size: size.key } : {} },
          price: price + extra,
          compareAtPrice: oldPrice ? oldPrice + extra : null,
          sku: null,
          stock,
          active: true,
          image: withColors ? images.get(color.key)! : null,
        })),
      })
    }
    return { categories: categories.size, products: PRODUCTS.length, media: media.size }
  },
})

async function* once(data: Buffer) {
  yield data
}

export const demoOperations = [loadDemo] as const
