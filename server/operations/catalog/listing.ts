import { and, count, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Language } from '../../../shared/languages'
import type { Money } from '../../../shared/money'
import { toReference } from '../../../shared/references'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import { products, variants } from '../../db/schema'
import type { ProductOption } from '../../db/schema'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'
import { loadMedia, publicMedia } from '../media/view'
import type { PublicImage } from '../media/view'
import { CURRENCY, optionKey, priceField } from './inputs'
import { coverImages } from './products'
import { searchQuery } from './search'
import { availabilityOf, sellableStock } from './stock'
import type { Availability } from './stock'

/** Which languages the shop has, and which one a visitor reads. */
export interface Reader {
  language: Language
  fallback: Language
  enabled: Language[]
}

/** The address of a page in one language: its own, or that of another language when it has none. */
export const slugIn = (slug: Translated, reader: Reader, language = reader.language) => pickTranslation(slug, language, reader.fallback)

/** The same page in every language of the shop, for `hreflang` and the language switch. */
export const slugsIn = (slug: Translated, reader: Reader) =>
  Object.fromEntries(reader.enabled.map(language => [language, slugIn(slug, reader, language)])) as Partial<Record<Language, string>>

export const money = (amount: number): Money => ({ amount, currency: CURRENCY })

export const SORTS = ['newest', 'price-asc', 'price-desc', 'relevance'] as const

export const filterFields = {
  available: z.boolean().default(false).describe('Only products that can be bought now'),
  minPrice: priceField.optional(),
  maxPrice: priceField.optional(),
  options: z.record(optionKey, z.array(optionKey).min(1).max(30)).default({})
    .refine(value => Object.keys(value).length <= 5, 'At most 5 options')
    .describe('Such as {"color": ["red", "blue"], "size": ["m"]}: red or blue, and in size m'),
  sort: z.enum(SORTS).optional().describe('newest when left out, or relevance for a search'),
  cursor: z.string().max(300).optional().describe('To get the next page: the `next` of the last one, with the same filters and sorting'),
  limit: z.int().min(1).max(60).default(24),
}

export type Filters = z.output<z.ZodObject<typeof filterFields>>

/** Which products a list is about, before the visitor's filters. */
export interface Scope {
  categoryIds?: number[]
  ids?: number[]
  search?: SQL
}

/** Active, with at least one variant on sale. Sold out still counts as on sale. */
const onSale = and(eq(products.status, 'active'), isNotNull(products.priceFrom))!

function scopeConditions({ categoryIds, ids, search }: Scope): SQL[] {
  const conditions = [onSale]
  if (categoryIds) {
    conditions.push(sql`exists (select 1 from product_categories pc where pc.product_id = ${products.id} and ${inArray(sql`pc.category_id`, categoryIds)})`)
  }
  if (ids) conditions.push(inArray(products.id, ids))
  if (search) conditions.push(sql`${products.search} @@ ${search}`)
  return conditions
}

/** All filters are about one and the same variant: "red, in size m, in stock, below this price". */
function filterCondition({ available, minPrice, maxPrice, options }: Filters): SQL | undefined {
  const conditions: SQL[] = []
  if (available) conditions.push(sql`${sellableStock} > 0`)
  if (minPrice !== undefined) conditions.push(sql`${variants.price} >= ${minPrice}`)
  if (maxPrice !== undefined) conditions.push(sql`${variants.price} <= ${maxPrice}`)
  for (const [key, values] of Object.entries(options)) conditions.push(inArray(sql`${variants.options} ->> ${key}`, values))
  if (!conditions.length) return undefined
  return sql`exists (select 1 from ${variants} where ${variants.productId} = ${products.id} and ${variants.active} and ${and(...conditions)})`
}

interface Order {
  by: SQL
  direction: 'asc' | 'desc'
  /** The value as text for a cursor, and back. */
  write: SQL
  read: (value: string) => SQL
  /** Accepts only what `write` can give, since a forged value would otherwise fail inside the database. */
  valid: (value: string) => boolean
}

function orderOf(sort: typeof SORTS[number], search?: SQL): Order {
  switch (sort) {
    case 'price-asc':
    case 'price-desc':
      return {
        by: sql`${products.priceFrom}`, direction: sort === 'price-asc' ? 'asc' : 'desc',
        write: sql`${products.priceFrom}::text`, read: value => sql`${value}::bigint`, valid: value => /^\d{1,15}$/.test(value),
      }
    case 'relevance': {
      if (!search) throw new OperationError('invalid_input', 'Sorting by relevance needs a search.')
      const by = sql`ts_rank(${products.search}, ${search})::float8`
      return {
        by, direction: 'desc', write: sql`(${by})::text`, read: value => sql`${value}::float8`,
        // Ranks are single-precision numbers, so nothing between 0 and 1e-45 can be one.
        valid: value => value === '0' || (/^\d(?:\.\d{1,20})?(?:e-\d{1,2})?$/.test(value) && Number(value) >= 1e-45),
      }
    }
    case 'newest':
      return {
        by: sql`${products.publishedAt}`, direction: 'desc',
        // Whole microseconds, which is all that PostgreSQL keeps. Dates as text have too many ways to be wrong.
        write: sql`(extract(epoch from ${products.publishedAt}) * 1000000)::bigint::text`,
        read: value => sql`(timestamptz 'epoch' + ${value}::bigint * interval '1 microsecond')`, valid: value => /^\d{1,16}$/.test(value),
      }
  }
}

const cursorSchema = z.tuple([z.enum(SORTS), z.string(), z.int().min(1).max(2_147_483_647)])

/**
 * A cursor holds the sorting value and id of the last product, so the next page starts right after it. Products
 * that appear or go in between neither repeat nor skip others, which page numbers cannot promise.
 */
function readCursor(cursor: string, sort: typeof SORTS[number], order: Order) {
  try {
    const [usedSort, value, id] = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()))
    if (usedSort === sort && order.valid(value)) return { value, id }
  }
  catch { /* Reported below. */ }
  throw new OperationError('invalid_input', 'The cursor does not fit this list. Start again without it.', { reason: 'bad_cursor' })
}

export interface ProductCard {
  ref: string
  title: string
  shortText: string
  slug: string
  /** Lowest and highest price of the variants on sale. */
  price: { from: Money, to: Money }
  /** Old price of the cheapest variant, when it is reduced. */
  compareAtPrice: Money | null
  availability: Availability
  /** The only variant, which can go into the basket at once. Null when there is a choice to make. */
  variant: string | null
  image: PublicImage | null
  /** Another view, for a hover or swipe. */
  secondImage: PublicImage | null
  /** The day it was first published, such as 2026-12-24, for a mark on new ones. */
  since: string | null
  /** Colors and other options with a swatch that are on sale. */
  swatches: { option: string, key: string, label: string, color: string }[]
}

export interface ProductList {
  products: ProductCard[]
  /** How many match in all, on every page. */
  total: number
  /** Give it back as `cursor` for the next page. Null on the last one. */
  next: string | null
}

export async function listProductCards(ctx: OperationContext, scope: Scope, filters: Filters, reader: Reader): Promise<ProductList> {
  const sort = filters.sort ?? (scope.search ? 'relevance' : 'newest')
  const order = orderOf(sort, scope.search)
  const after = filters.cursor === undefined ? null : readCursor(filters.cursor, sort, order)
  const matching = and(...scopeConditions(scope), filterCondition(filters))
  const compare = sql.raw(order.direction === 'asc' ? '>' : '<')
  const direction = sql.raw(order.direction)

  const [total] = await ctx.db.select({ count: count() }).from(products).where(matching)
  const rows = await ctx.db.select({ row: products, value: sql<string>`${order.write}` }).from(products)
    .where(and(matching, after ? sql`(${order.by}, ${products.id}) ${compare} (${order.read(after.value)}, ${after.id})` : undefined))
    .orderBy(sql`${order.by} ${direction}`, sql`${products.id} ${direction}`)
    .limit(filters.limit + 1)
  const page = rows.slice(0, filters.limit)
  const last = page.at(-1)
  return {
    products: await toCards(ctx, page.map(({ row }) => row), reader),
    total: total!.count,
    next: rows.length > filters.limit ? Buffer.from(JSON.stringify([sort, last!.value, last!.row.id])).toString('base64url') : null,
  }
}

/** Products by id in the order given. Those that visitors may not see are left out. */
export async function cardsById(ctx: OperationContext, ids: number[], reader: Reader): Promise<ProductCard[]> {
  if (!ids.length) return []
  const rows = await ctx.db.select().from(products).where(and(...scopeConditions({ ids })))
  return toCards(ctx, ids.flatMap(id => rows.find(row => row.id === id) ?? []), reader)
}

/** Loads what cards need for all products at once: three queries, however many there are. */
async function toCards(ctx: OperationContext, rows: (typeof products.$inferSelect)[], reader: Reader): Promise<ProductCard[]> {
  if (!rows.length) return []
  const ids = rows.map(row => row.id)
  const own = await publicVariants(ctx, ids)
  const covers = await coverImages(ctx, ids, 2)
  const view = publicMedia(await loadMedia(ctx, [...covers.values()].flat()), reader.language, reader.fallback)
  const text = (value: Translated) => pickTranslation(value, reader.language, reader.fallback)
  return rows.map((row) => {
    const list = own.get(row.id) ?? []
    const prices = list.map(variant => variant.price)
    const [image, second] = covers.get(row.id) ?? []
    return {
      ref: toReference('P', row.id),
      title: text(row.title),
      shortText: text(row.shortText),
      slug: slugIn(row.slug, reader),
      price: priceRange(prices)!,
      compareAtPrice: cheapestOldPrice(list),
      availability: bestAvailability(list),
      variant: list.length === 1 ? toReference('V', list[0]!.id) : null,
      image: view.image(image ?? null),
      secondImage: view.image(second ?? null),
      since: row.publishedAt?.toISOString().slice(0, 10) ?? null,
      swatches: offeredOptions(row.options, list).flatMap(option => option.values.flatMap(value =>
        value.swatch ? [{ option: option.key, key: value.key, label: text(value.label), color: value.swatch }] : [])),
    }
  })
}

type PublicVariant = Awaited<ReturnType<typeof publicVariants>> extends Map<number, (infer Row)[]> ? Row : never

/** Variants on sale by product, in display order. */
export async function publicVariants(ctx: OperationContext, productIds: number[]) {
  const rows = await ctx.db.select({
    id: variants.id, productId: variants.productId, sku: variants.sku, options: variants.options, price: variants.price,
    compareAtPrice: variants.compareAtPrice, imageId: variants.imageId, sellable: sellableStock.mapWith(Number),
  }).from(variants).where(and(inArray(variants.productId, productIds), variants.active)).orderBy(variants.position, variants.id)
  return Map.groupBy(rows, row => row.productId)
}

/** Null when nothing is on sale: the price of a variant that is not offered stays with staff. */
export function priceRange(prices: number[]) {
  return prices.length ? { from: money(Math.min(...prices)), to: money(Math.max(...prices)) } : null
}

export function cheapestOldPrice(list: PublicVariant[]): Money | null {
  const cheapest = list.reduce<PublicVariant | null>((best, item) => !best || item.price < best.price ? item : best, null)
  return cheapest?.compareAtPrice ? money(cheapest.compareAtPrice) : null
}

export function bestAvailability(list: PublicVariant[]): Availability {
  const all = list.map(variant => availabilityOf(variant.sellable))
  return all.includes('in-stock') ? 'in-stock' : all.includes('low') ? 'low' : 'out'
}

/** The options without the values that no variant on sale has. */
export function offeredOptions(options: ProductOption[], list: PublicVariant[]): ProductOption[] {
  return options.map(option => ({
    ...option, values: option.values.filter(value => list.some(variant => variant.options[option.key] === value.key)),
  }))
}

export interface Facets {
  price: { min: Money, max: Money } | null
  options: { key: string, name: string, values: { key: string, label: string, swatch: string | null, products: number }[] }[]
}

/**
 * What a list can be filtered by. Counted over the whole scope and not over what is left after filtering, so
 * that choices do not vanish while a visitor is choosing.
 */
export async function loadFacets(ctx: OperationContext, scope: Scope, reader: Reader): Promise<Facets> {
  const where = and(...scopeConditions(scope), variants.active)
  const [range] = await ctx.db.select({
    min: sql<string | null>`min(${variants.price})`, max: sql<string | null>`max(${variants.price})`,
  }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(where)
  const { rows } = await ctx.db.execute<{ key: string, value: string, products: number, oldest: number }>(sql`
    select chosen.key, chosen.value, count(distinct products.id)::int as products, min(products.id) as oldest
    from products join variants on variants.product_id = products.id
    cross join lateral jsonb_each_text(variants.options) chosen
    where ${where} group by 1, 2`)
  // Products can disagree on how a value is written or which color it has. The oldest one decides.
  const oldest = [...new Set(rows.map(row => row.oldest))]
  const sources = oldest.length
    ? await ctx.db.select({ id: products.id, options: products.options }).from(products).where(inArray(products.id, oldest))
    : []
  const found = rows.flatMap((row) => {
    const option = sources.find(source => source.id === row.oldest)?.options.find(item => item.key === row.key)
    const place = option?.values.findIndex(value => value.key === row.value) ?? -1
    return option && place >= 0 ? [{ ...option.values[place]!, option: row.key, name: option.name, place, products: row.products, oldest: row.oldest }] : []
  }).sort((a, b) => a.oldest - b.oldest || a.place - b.place)
  const text = (value: Translated) => pickTranslation(value, reader.language, reader.fallback)
  return {
    price: range?.min ? { min: money(Number(range.min)), max: money(Number(range.max)) } : null,
    options: [...Map.groupBy(found, row => row.option)].map(([key, values]) => ({
      key,
      name: text(values[0]!.name),
      values: values.sort((a, b) => a.place - b.place).map(({ key, label, swatch, products }) => ({ key, label: text(label), swatch: swatch ?? null, products })),
    })),
  }
}

export function scopeFromSearch(text: string): Scope | null {
  const search = searchQuery(text, 'visitor')
  return search && { search }
}
