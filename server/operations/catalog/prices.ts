import { inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { parseReference, referenceField, toReference } from '../../../shared/references'
import { productCategories, products, variants } from '../../db/schema'
import type { ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { CURRENCY, MAX_PRICE } from './inputs'
import { lowestPrice } from './search'
import { loadTree, withDescendants } from './tree'
import { productNotFound } from './variants'

const MAX_PRODUCTS = 2000

const input = z.strictObject({
  products: z.array(referenceField('P')).min(1).max(500).optional().describe('Exactly these products'),
  category: referenceField('C', 'All products in this category or below it, whatever their status').optional(),
  change: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('percent'), value: z.number().min(-90).max(900).describe('Such as 12.5 or -20') }),
    z.strictObject({ type: z.literal('amount'), value: z.int().min(-MAX_PRICE).max(MAX_PRICE).describe('Rials to add; negative to subtract') }),
  ]),
  roundTo: z.int().min(1).max(100_000_000).default(10_000)
    .describe('New prices are rounded to a multiple of this many rials; 10000 is 1000 tomans. A price that rounding would move '
      + 'the wrong way stays as it is, so use a smaller number for cheap products'),
  crossOutOldPrice: z.boolean().default(false)
    .describe('For a reduction: show the present price crossed out beside the new one. A price that is already crossed out stays'),
}).refine(value => !value.products !== !value.category, 'Send either products or category')

type Input = z.output<typeof input>

/** Rounds a new price, but never past the old one: a reduction cannot raise a price, nor an increase lower it. */
export function roundPrice(price: number, exact: number, roundTo: number): number {
  const rounded = Math.round(exact / roundTo) * roundTo
  if (exact === price) return price
  return exact < price ? Math.min(rounded, price) : Math.max(rounded, price)
}

/** Works out every new price. With `lock`, nobody can change the prices until this change is saved. */
async function computePrices(ctx: ReviewContext, { products: listed, category, change, roundTo, crossOutOldPrice }: Input, lock: boolean) {
  const chosen = category
    ? inArray(products.id, ctx.db.select({ id: productCategories.productId }).from(productCategories)
        .where(inArray(productCategories.categoryId, withDescendants((await loadTree(ctx)).require(category)).map(node => node.row.id))))
    : inArray(products.id, listed!)
  const query = ctx.db.select({ id: products.id, title: products.title }).from(products).where(chosen).orderBy(products.id).limit(MAX_PRODUCTS + 1)
  const found = await (lock ? query.for('update') : query)
  const missing = listed?.find(id => !found.some(row => row.id === id))
  if (missing) throw productNotFound(missing)
  if (!found.length) throw new OperationError('invalid_input', 'There are no products in this category.')
  if (found.length > MAX_PRODUCTS) throw new OperationError('invalid_input', `This would change more than ${MAX_PRODUCTS} products. Choose smaller categories.`)

  const own = ctx.db.select().from(variants).where(inArray(variants.productId, found.map(row => row.id))).orderBy(variants.id)
  const rows = await (lock ? own.for('update') : own)
  const byProduct = Map.groupBy(rows, row => row.productId)
  return found.map(({ id, title }) => ({
    id,
    title,
    variants: byProduct.get(id)!.map(({ id: variantId, price, compareAtPrice }) => {
      const exact = change.type === 'percent' ? price * (100 + change.value) / 100 : price + change.value
      const next = roundPrice(price, exact, roundTo)
      if (next < 0 || next > MAX_PRICE || (next === 0 && price > 0)) {
        throw new OperationError('invalid_input', `The new price of ${toReference('V', variantId)} would be ${next} rials. Use a smaller change or a smaller roundTo.`, {
          reason: 'bad_price', variant: toReference('V', variantId), price, newPrice: next,
        })
      }
      const crossed = crossOutOldPrice ? compareAtPrice ?? price : compareAtPrice
      return {
        id: variantId,
        before: { price, compareAtPrice },
        // A crossed-out price at or below the new one would claim a reduction that is not there.
        after: { price: next, compareAtPrice: crossed !== null && crossed > next ? crossed : null },
      }
    }),
  }))
}

type Computed = Awaited<ReturnType<typeof computePrices>>

const percentOf = ({ before, after }: Computed[number]['variants'][number]) =>
  before.price ? Math.round((after.price / before.price - 1) * 1000) / 10 : 0

function range(numbers: number[]) {
  return numbers.reduce(({ min, max }, number) => ({ min: Math.min(min, number), max: Math.max(max, number) }), { min: Infinity, max: -Infinity })
}

/** The whole change in numbers, so that nothing hides behind the examples. */
function summarize(all: Computed) {
  const rows = all.flatMap(product => product.variants)
  const count = (test: (row: typeof rows[number]) => boolean) => rows.filter(test).length
  return {
    products: all.length,
    variants: rows.length,
    lowered: count(({ before, after }) => after.price < before.price),
    raised: count(({ before, after }) => after.price > before.price),
    /** Because rounding would have moved them the wrong way or back to where they were. */
    unchanged: count(({ before, after }) => after.price === before.price),
    crossedOutPricesRemoved: count(({ before, after }) => before.compareAtPrice !== null && after.compareAtPrice === null),
    changePercent: range(rows.map(percentOf)),
    pricesBefore: range(rows.map(row => row.before.price)),
    pricesAfter: range(rows.map(row => row.after.price)),
  }
}

export const previewPrices = defineOperation({
  name: 'catalog.preview-prices',
  description: 'Shows what catalog.change-prices would do with the same input, without changing anything: totals for the whole '
    + 'change, and the 30 products that change most, with old and new prices.',
  kind: 'read',
  input,
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, change) {
    const all = await computePrices(ctx, change, false)
    const size = (product: Computed[number]) => Math.max(...product.variants.map(variant => Math.abs(percentOf(variant))))
    return {
      ...summarize(all),
      currency: CURRENCY,
      examples: all.toSorted((a, b) => size(b) - size(a)).slice(0, 30).map(({ id, title, variants }) => ({
        ref: toReference('P', id), title, variants: variants.map(({ id, before, after }) => ({ ref: toReference('V', id), before, after })),
      })),
    }
  },
})

/** Only the products where a price moves. Rounding can leave some, or all, as they were. */
function changed(everything: Computed): Computed {
  const differs = ({ before, after }: Computed[number]['variants'][number]) =>
    before.price !== after.price || before.compareAtPrice !== after.compareAtPrice
  const all = everything.filter(product => product.variants.some(differs))
  if (!all.length) {
    throw new OperationError('invalid_input', 'No price would change. The change is smaller than the rounding: use a smaller roundTo.', { reason: 'nothing_changes' })
  }
  return all
}

const priceChanges = (all: Computed) => all.map(({ id, variants }) => {
  const prices = (side: 'before' | 'after') => variants.map(variant => ({ ref: toReference('V', variant.id), ...variant[side] }))
  return { target: toReference('P', id), before: { variants: prices('before') }, after: { variants: prices('after') } }
})

export const changePrices = defineOperation({
  name: 'catalog.change-prices',
  description: 'Raises or lowers the prices of many products at once, by percent or amount. Check it with catalog.preview-prices first. '
    + 'For one product, use catalog.update-variants.',
  kind: 'write',
  input,
  permission: 'catalog.write',
  risk: 'approval',
  review: async (ctx, change) => priceChanges(changed(await computePrices(ctx, change, true))),
  async facts(ctx, { change }, changes) {
    const prices = changes.flatMap(({ after }) => (after as ReturnType<typeof priceChanges>[number]['after']).variants.map(({ price }) => price))
    const ids = changes.map(({ target }) => parseReference('P', target)!)
    const rows = await ctx.db.select({ id: products.id, title: products.title }).from(products).where(inArray(products.id, ids))
    return {
      summary: [
        { name: 'products', value: changes.length },
        { name: 'variants', value: prices.length },
        { name: 'change', value: change.value, kind: change.type === 'percent' ? 'percent' : 'money' },
        { name: 'lowest', value: prices.reduce((a, b) => Math.min(a, b), Infinity), kind: 'money' },
        { name: 'highest', value: prices.reduce((a, b) => Math.max(a, b), 0), kind: 'money' },
      ],
      titles: Object.fromEntries(rows.map(({ id, title }) => [toReference('P', id), title])),
    }
  },
  async run(ctx, change) {
    const everything = await computePrices(ctx, change, true)
    const all = changed(everything)
    const next = all.flatMap(product => product.variants.map(({ id, after }) => ({ id, price: after.price, compare_at: after.compareAtPrice })))
    await ctx.db.execute(sql`update variants set price = new.price, compare_at_price = new.compare_at
      from jsonb_to_recordset(${JSON.stringify(next)}::jsonb) as new (id int, price bigint, compare_at bigint)
      where variants.id = new.id`)
    const ids = all.map(product => product.id)
    await ctx.db.update(products).set({ revision: sql`${products.revision} + 1`, updatedAt: ctx.now, priceFrom: lowestPrice })
      .where(inArray(products.id, ids))
    priceChanges(all).forEach(entry => ctx.audit(entry))
    return summarize(everything)
  },
})

export const priceOperations = [previewPrices, changePrices] as const
