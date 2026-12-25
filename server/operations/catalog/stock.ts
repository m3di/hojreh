import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { referenceField, toReference } from '../../../shared/references'
import { stockMovements, stockReservations, variants } from '../../db/schema'
import { raiseAlert } from '../../alerts/raise'
import { actorLabel } from '../actor'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'

export const MAX_STOCK = 1_000_000

/** Reasons a person can give. The server adds the others. */
export const STOCK_REASONS = ['received', 'returned', 'sold-elsewhere', 'damaged', 'lost', 'correction'] as const

type Reason = typeof STOCK_REASONS[number] | 'initial' | 'sold' | 'order-cancelled'

/** At this many or fewer, visitors see that only a few are left. */
export const LOW_STOCK = 3

/**
 * How many of a variant can be sold now: what is in stock without what is held for unfinished orders. Everything that
 * asks "is it available" goes through this. A reservation counts until it is deleted, also when its time is over:
 * the order's payment is checked first. For queries on `variants` under its own name.
 */
export const sellableStock = sql<number>`(variants.stock - coalesce((
  select sum(held.quantity) from stock_reservations held where held.variant_id = variants.id), 0))::int`

/** How many of each variant are held for unfinished orders. They are still on the shelf, and part of the stock. */
export async function heldStock(ctx: ReviewContext, variantIds: number[]): Promise<Map<number, number>> {
  if (!variantIds.length) return new Map()
  const rows = await ctx.db.select({ id: stockReservations.variantId, quantity: sql<number>`sum(${stockReservations.quantity})::int` })
    .from(stockReservations).where(inArray(stockReservations.variantId, variantIds)).groupBy(stockReservations.variantId)
  return new Map(rows.map(row => [row.id, row.quantity]))
}

export type Availability = 'in-stock' | 'low' | 'out'

/** What visitors may know about stock. The exact number stays with staff. */
export function availabilityOf(sellable: number): Availability {
  return sellable <= 0 ? 'out' : sellable <= LOW_STOCK ? 'low' : 'in-stock'
}

export interface StockChange {
  variantId: number
  /** Works out the change from the stock at this moment, while nobody else can change it. */
  change: (stock: number, ref: string) => number
}

/**
 * The only way stock changes: locks the variants, checks every result and records a movement for each. Changes
 * made at the same time wait for each other, so none is lost and stock is never negative, nor below what is held for
 * orders. To move goods that an order holds, delete its reservation first, in the same transaction.
 */
export async function moveStock(ctx: OperationContext, changes: StockChange[], reason: Reason, note?: string) {
  const ids = changes.map(change => change.variantId)
  // Always locked in the same order, so that two changes cannot wait for each other.
  const rows = await ctx.db.select({ id: variants.id, stock: variants.stock }).from(variants)
    .where(inArray(variants.id, ids)).orderBy(variants.id).for('no key update')
  const missing = ids.filter(id => !rows.some(row => row.id === id)).map(id => toReference('V', id))
  if (missing.length) throw new OperationError('not_found', `There is no variant ${missing.join(', ')}. catalog.get-product lists a product's variants.`, { missing })

  // Asked only now: a reservation made while this waited for the lock is not in the first answer.
  const held = await heldStock(ctx, ids)

  // The same variant may come twice, such as in two lines of a basket: each change starts from the one before it.
  const current = new Map(rows.map(row => [row.id, row.stock]))
  const results = changes.map(({ variantId, change }) => {
    const ref = toReference('V', variantId)
    const before = current.get(variantId)!
    const difference = change(before, ref)
    const after = before + difference
    if (after < 0) {
      throw new OperationError('conflict', `${ref} has ${before} in stock, so ${-difference} cannot be taken out.`, { reason: 'not_enough_stock', variant: ref, stock: before })
    }
    const reserved = held.get(variantId) ?? 0
    if (difference < 0 && after < reserved) {
      throw new OperationError('conflict', `${ref} has ${before} in stock, of which ${reserved} are held for unfinished orders. Cancel such an order first, or wait until it is paid or ends.`, {
        reason: 'held_for_orders', variant: ref, stock: before, held: reserved,
      })
    }
    if (after > MAX_STOCK) throw new OperationError('invalid_input', `The stock of ${ref} would be above ${MAX_STOCK}.`)
    current.set(variantId, after)
    return { id: variantId, ref, before, after, change: difference }
  })
  const moved = results.filter(result => result.change !== 0)
  if (moved.length) {
    await ctx.db.execute(sql`update variants set stock = new.stock
      from jsonb_to_recordset(${JSON.stringify([...current].map(([id, stock]) => ({ id, stock })))}::jsonb) as new (id int, stock int)
      where variants.id = new.id`)
    await ctx.db.insert(stockMovements).values(moved.map(({ id, after, change }) => ({
      variantId: id, at: ctx.now, change, stockAfter: after, reason, note: note || null, actorLabel: actorLabel(ctx.actor),
    })))
    // Only what customers buy. Whoever counts the shelf sees the numbers anyway.
    const free = (id: number, stock: number) => stock - (held.get(id) ?? 0)
    const low = reason === 'sold' ? moved.filter(({ id, before, after }) => free(id, before) > LOW_STOCK && free(id, after) <= LOW_STOCK) : []
    const out = reason === 'sold' ? moved.filter(({ id, before, after }) => free(id, before) > 0 && free(id, after) <= 0) : []
    const ids = [...new Set([...low, ...out].map(({ id }) => id))]
    if (ids.length) await raiseAlert(ctx, ['stock'], { variants: ids })
  }
  return results.map(({ ref, before, after }) => ({ variant: ref, before, stock: after }))
}

/** Refuses to delete variants that an unfinished order holds. Locks them, so that no order can take them meanwhile. */
export async function requireNotHeld(ctx: ReviewContext, variantIds: number[]) {
  if (!variantIds.length) return
  await ctx.db.select({ id: variants.id }).from(variants).where(inArray(variants.id, variantIds)).orderBy(variants.id).for('update')
  const [row] = await ctx.db.select({ id: stockReservations.variantId }).from(stockReservations).where(inArray(stockReservations.variantId, variantIds)).limit(1)
  if (row) throw new OperationError('conflict', `${toReference('V', row.id)} is held for an unfinished order. Try again when that order is paid, cancelled or has ended.`, { reason: 'held_for_orders', variant: toReference('V', row.id) })
}

const eachOnce = (items: { variant: number }[]) => new Set(items.map(item => item.variant)).size === items.length

const noteField = z.string().trim().max(300).optional().describe('Shown in the stock history, such as a delivery number. No customer data')

async function record(ctx: OperationContext, changes: StockChange[], reason: Reason, note?: string) {
  const results = await moveStock(ctx, changes, reason, note)
  for (const { variant, before, stock } of results) ctx.audit({ target: variant, before: { stock: before }, after: { stock, reason } })
  return { variants: results.map(({ variant, stock }) => ({ variant, stock })) }
}

export const adjustStock = defineOperation({
  name: 'catalog.adjust-stock',
  description: 'Adds to or takes from the stock of variants, with a reason. All changes are saved or none. '
    + 'After counting the shelf, use catalog.count-stock.',
  kind: 'write',
  input: z.strictObject({
    items: z.array(z.strictObject({
      variant: referenceField('V'),
      change: z.int().min(-MAX_STOCK).max(MAX_STOCK).refine(value => value !== 0, 'Must not be 0').describe('Such as 12 or -1'),
    })).min(1).max(200).refine(eachOnce, 'A variant is listed twice'),
    reason: z.enum(STOCK_REASONS),
    note: noteField,
  }),
  permission: 'catalog.write',
  risk: 'direct',
  run: (ctx, { items, reason, note }) =>
    record(ctx, items.map(({ variant, change }) => ({ variantId: variant, change: () => change })), reason, note),
})

export const countStock = defineOperation({
  name: 'catalog.count-stock',
  description: 'Corrects stock to what was counted on the shelf, with everything that is still there for unfinished orders. Send the stock you saw in the shop too: if something was '
    + 'sold or received since, the correction is refused instead of undoing it.',
  kind: 'write',
  input: z.strictObject({
    items: z.array(z.strictObject({
      variant: referenceField('V'),
      expected: z.int().min(0).describe('Stock that the shop showed when you counted'),
      counted: z.int().min(0).max(MAX_STOCK),
    })).min(1).max(200).refine(eachOnce, 'A variant is listed twice'),
    note: noteField,
  }),
  permission: 'catalog.write',
  risk: 'direct',
  run: (ctx, { items, note }) => record(ctx, items.map(({ variant, expected, counted }) => ({
    variantId: variant,
    change(stock, ref) {
      if (stock === expected) return counted - stock
      throw new OperationError('conflict', `The stock of ${ref} is ${stock} now, not ${expected}. Count again.`, {
        reason: 'stock_changed', variant: ref, stock, expected,
      })
    },
  })), 'correction', note),
})

export const listStockMovements = defineOperation({
  name: 'catalog.list-stock-movements',
  description: 'The stock history of a variant, newest first: what changed, why, who did it and the stock after it.',
  kind: 'read',
  input: z.strictObject({
    variant: referenceField('V'),
    before: z.int().min(1).optional().describe('To get the next page: the `next` of the last one'),
    limit: z.int().min(1).max(100).default(50),
  }),
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, { variant, before, limit }) {
    const rows = await ctx.db.select().from(stockMovements)
      .where(and(eq(stockMovements.variantId, variant), before ? lt(stockMovements.id, before) : undefined))
      .orderBy(desc(stockMovements.id)).limit(limit + 1)
    return {
      movements: rows.slice(0, limit).map(({ at, change, stockAfter, reason, note, actorLabel }) => ({ at, change, stockAfter, reason, note, by: actorLabel })),
      next: rows.length > limit ? rows[limit - 1]!.id : null,
    }
  },
})

export const stockOperations = [adjustStock, countStock, listStockMovements] as const
