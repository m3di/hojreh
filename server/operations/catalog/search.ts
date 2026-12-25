import { eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { searchWords } from '../../../shared/search'
import type { Translated } from '../../../shared/translated'
import { products, variants } from '../../db/schema'
import type { OperationContext } from '../define'

/** Far more than any title, and it keeps a very long text from filling the index. */
const MAX_WORDS = 1000
const MAX_QUERY_WORDS = 8

/** Words hold only letters and digits, so quoting them is enough to be safe inside the vector's own syntax. */
const quoted = (word: string) => `'${word.slice(0, 60)}'`

/** A: titles. B: stock codes. D: details. C: what visitors must not find, such as the code of a variant not on sale. */
type Weight = 'A' | 'B' | 'C' | 'D'

function vectorOf(parts: { weight: Weight, texts: string[] }[]): string {
  const entries: string[] = []
  let position = 0
  for (const { weight, texts } of parts) {
    for (const text of texts) {
      for (const word of searchWords(text)) {
        if (++position > MAX_WORDS) return entries.join(' ')
        entries.push(`${quoted(word)}:${position}${weight}`)
      }
      // A gap, so that the last word of one text is not next to the first of another.
      position++
    }
  }
  return entries.join(' ')
}

/**
 * The search condition for what a person typed, or null when it has no words. Every word must be found, each
 * as the beginning of a word. Persian compounds are written apart, with a half-space or joined (نیم بوت,
 * نیم‌بوت, نیمبوت), so a word may also be found joined with its neighbour, or as two words in a row.
 */
export function searchQuery(text: string, reader: 'visitor' | 'staff'): SQL | null {
  const mark = reader === 'visitor' ? '*ABD' : '*'
  const words = searchWords(text).slice(0, MAX_QUERY_WORDS)
  if (!words.length) return null
  const query = words.map((word, index) => {
    const forms = [word]
    if (index > 0) forms.push(words[index - 1]! + word)
    if (index < words.length - 1) forms.push(word + words[index + 1]!)
    return `(${forms.map(form => `${quoted(form)}:${mark}`).join('|')})`
  }).join('&')
  return sql`${query}::tsquery`
}

/** Joined forms of neighbouring words, so that a compound typed as one word finds a title that has it as two. */
function joinedPairs(texts: string[]): string[] {
  return texts.map((text) => {
    const words = searchWords(text)
    return words.slice(1).map((word, index) => words[index]! + word).join(' ')
  })
}

/** The price a product is sorted by: the lowest of its variants on sale. Null when there are none. */
export const lowestPrice = sql<number | null>`(select min(price) from variants where active and product_id = ${products}.id)`

/** Brings what is derived from a product and its variants up to date. Every change to either ends with this. */
export async function refreshProduct(ctx: OperationContext, id: number): Promise<void> {
  const [product] = await ctx.db.select({
    title: products.title, shortText: products.shortText, options: products.options, specifications: products.specifications,
  }).from(products).where(eq(products.id, id))
  const own = await ctx.db.select({ sku: variants.sku, options: variants.options, active: variants.active }).from(variants).where(eq(variants.productId, id))
  const texts = (value: Translated) => Object.values(value)
  const titles = texts(product!.title)
  const skus = (active: boolean) => {
    const codes = own.flatMap(variant => variant.active === active && variant.sku ? [variant.sku] : [])
    return [...codes, ...joinedPairs(codes)]
  }
  const labels = (offered: boolean) => product!.options.flatMap(({ key, values }) => values
    .filter(value => own.some(variant => variant.active && variant.options[key] === value.key) === offered)
    .flatMap(value => texts(value.label)))
  const search = vectorOf([
    { weight: 'A', texts: [...titles, ...joinedPairs(titles)] },
    { weight: 'B', texts: skus(true) },
    {
      weight: 'D',
      texts: [
        ...texts(product!.shortText),
        ...labels(true),
        ...product!.specifications.flatMap(item => texts(item.value)),
      ],
    },
    { weight: 'C', texts: [...skus(false), ...labels(false)] },
  ])
  await ctx.db.update(products).set({ search: sql`${search}::tsvector`, priceFrom: lowestPrice }).where(eq(products.id, id))
}
