import { asc, eq, inArray } from 'drizzle-orm'
import type { Attention, FulfilmentState, PaymentState } from '../../../shared/orders'
import { orderEvents, orderItems, orders, payments, refunds, stockReservations, variants } from '../../db/schema'
import { alertChange } from '../../alerts/raise'
import { getSecretBox } from '../../runtime'
import { actorLabel } from '../actor'
import { moveStock, sellableStock } from '../catalog/stock'
import type { OperationContext, ReviewContext } from '../define'
import { OperationError } from '../errors'

export type OrderRow = typeof orders.$inferSelect
export type OrderItemRow = typeof orderItems.$inferSelect

/** The secret part of a customer's link. Made from the number, so it is not stored and a copied database has no links. */
export const orderKey = (number: string) => getSecretBox().sign('order', number)

export const orderNotFound = (number: string) => new OperationError('not_found', `There is no order ${number}. orders.list shows what exists.`)

/** Reads an order. With `lock`, everything about it waits: payments, staff and jobs. Always taken before anything else of it. */
export async function readOrder(ctx: ReviewContext, number: string, options: { lock?: boolean } = {}): Promise<OrderRow> {
  const query = ctx.db.select().from(orders).where(eq(orders.number, number))
  const [row] = await (options.lock ? query.for('update') : query)
  if (!row) throw orderNotFound(number)
  return row
}

export const itemsOf = (ctx: ReviewContext, orderId: number) =>
  ctx.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.position))

/** Adds to the order's history. `data` is seen by customers and agents: never put personal data in it. */
export async function record(ctx: OperationContext, orderId: number, type: string, data: Record<string, unknown> = {}, note?: string) {
  // The person who approved is recorded, but the note is not theirs.
  if (ctx.askedBy !== undefined) data = { ...data, askedBy: ctx.askedBy }
  await ctx.db.insert(orderEvents).values({ orderId, type, data, note: note || null, at: ctx.now, actorLabel: actorLabel(ctx.actor) })
}

export type OrderChange = Partial<Pick<OrderRow,
  'paymentState' | 'fulfilment' | 'stockState' | 'holdUntil' | 'cancelReason' | 'attention' | 'carrier' | 'trackingCode' | 'trackingUrl' | 'transferReference'>>

/** Saves a change of an order, and lets staff know when it is something to know about. `order` is how it was before. */
export async function saveOrder(ctx: OperationContext, order: OrderRow, change: OrderChange) {
  await ctx.db.update(orders).set(change).where(eq(orders.id, order.id))
  await alertChange(ctx, order, change)
}

/** What the audit log and the timeline show of an order: states, never the customer. */
export const stateOf = (order: Pick<OrderRow, 'paymentState' | 'fulfilment' | 'attention'>) =>
  ({ paymentState: order.paymentState, fulfilment: order.fulfilment, attention: order.attention })

export const withAttention = (order: Pick<OrderRow, 'attention'>, ...added: Attention[]): Attention[] => [...new Set([...order.attention, ...added])]
export const withoutAttention = (order: Pick<OrderRow, 'attention'>, ...gone: Attention[]): Attention[] => order.attention.filter(item => !gone.includes(item))

/** Moves the goods of an order out of the stock. What it held is given up first, so that it does not stand in its own way. */
export async function takeStock(ctx: OperationContext, order: Pick<OrderRow, 'id' | 'number'>, items: Pick<OrderItemRow, 'variantId' | 'quantity'>[]) {
  await releaseStock(ctx, order.id)
  await moveStock(ctx, items.map(({ variantId, quantity }) => ({ variantId, change: () => -quantity })), 'sold', order.number)
}

export async function releaseStock(ctx: OperationContext, orderId: number) {
  await ctx.db.delete(stockReservations).where(eq(stockReservations.orderId, orderId))
}

/** Puts the goods back. Those whose variant was deleted since have no place to go back to. */
export async function returnStock(ctx: OperationContext, order: Pick<OrderRow, 'id' | 'number'>, items: Pick<OrderItemRow, 'variantId' | 'quantity'>[]) {
  const existing = await existingVariants(ctx, items)
  const back = items.filter(item => existing.has(item.variantId))
  if (back.length) await moveStock(ctx, back.map(({ variantId, quantity }) => ({ variantId, change: () => quantity })), 'order-cancelled', order.number)
}

export async function existingVariants(ctx: ReviewContext, items: Pick<OrderItemRow, 'variantId'>[]): Promise<Set<number>> {
  const rows = await ctx.db.select({ id: variants.id }).from(variants).where(inArray(variants.id, items.map(item => item.variantId))).orderBy(variants.id).for('no key update')
  return new Set(rows.map(row => row.id))
}

/** The provider has said that the customer paid, the shop has no money, and nobody has settled it yet. */
export const isPaidAtProvider = (payment: Pick<typeof payments.$inferSelect, 'state' | 'unneededAt'>) => payment.state === 'waiting' && payment.unneededAt !== null

/** Money that came in and went back, from the payments and refunds themselves. */
export async function moneyOf(ctx: ReviewContext, orderId: number) {
  const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0)
  const paid = sum(await ctx.db.select({ amount: payments.amount, state: payments.state }).from(payments).where(eq(payments.orderId, orderId)).then(rows => rows.filter(row => row.state === 'paid')))
  const refunded = sum(await ctx.db.select({ amount: refunds.amount }).from(refunds).where(eq(refunds.orderId, orderId)))
  return { paid, refunded, kept: paid - refunded }
}

export function paidStateFor(total: number, { paid, refunded, kept }: Awaited<ReturnType<typeof moneyOf>>): PaymentState {
  if (!paid || !refunded || kept >= total) return 'paid'
  return kept <= 0 ? 'refunded' : 'part-refunded'
}

export const isOpen = (fulfilment: FulfilmentState) => fulfilment !== 'cancelled' && fulfilment !== 'delivered'

/** Whether `takeStock` would find all goods, counting what this order holds itself. Locks the variants, so that it stays true. */
export async function goodsAreThere(ctx: ReviewContext, order: Pick<OrderRow, 'id'>, items: Pick<OrderItemRow, 'variantId' | 'quantity'>[]): Promise<boolean> {
  if ((await existingVariants(ctx, items)).size < new Set(items.map(item => item.variantId)).size) return false
  const ids = items.map(item => item.variantId)
  const free = await ctx.db.select({ id: variants.id, count: sellableStock.mapWith(Number) }).from(variants).where(inArray(variants.id, ids))
  const own = await ctx.db.select().from(stockReservations).where(eq(stockReservations.orderId, order.id))
  return items.every(({ variantId, quantity }) =>
    (free.find(row => row.id === variantId)?.count ?? 0) + (own.find(row => row.variantId === variantId)?.quantity ?? 0) >= quantity)
}

/** Whether money for this order is for buying its goods: it waits for it, or ended only because it did not come in time. */
export const wantsMoney = (order: Pick<OrderRow, 'paymentState' | 'fulfilment' | 'cancelReason'>) =>
  order.fulfilment === 'cancelled' ? order.paymentState === 'void' && order.cancelReason === 'unpaid' : order.paymentState === 'pending'

/**
 * What money that has arrived means for its order. It is there, so whatever is wrong is for a person to solve.
 * `money` counts it already, and `goods` says whether the goods are there, which only matters when the order wants them.
 */
export function planMoney(order: OrderRow, money: Awaited<ReturnType<typeof moneyOf>>, goods: boolean): OrderChange {
  const paymentState = paidStateFor(order.total, money)
  if (!wantsMoney(order)) {
    // Somebody cancelled it on purpose, so it stays cancelled.
    const mark = order.paymentState === 'void' ? 'refund-due' : 'paid-twice'
    return { paymentState, attention: withAttention(order, mark) }
  }
  const late = order.fulfilment === 'cancelled'
  if (!goods) return { paymentState, stockState: 'none', holdUntil: null, attention: withAttention(order, 'paid-without-stock') }
  return {
    paymentState, stockState: 'taken', holdUntil: null, ...late && { fulfilment: 'new', cancelReason: null, attention: withAttention(order, 'late-payment') },
  }
}
