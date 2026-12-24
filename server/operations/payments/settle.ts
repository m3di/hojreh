import { and, eq, gt, inArray, isNotNull, ne } from 'drizzle-orm'
import { z } from 'zod'
import { secretField } from '../../../shared/private-fields'
import { orders, payments, unknownPayments } from '../../db/schema'
import { enqueue } from '../../jobs/queue'
import { hashToken, newToken } from '../../security/tokens'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { itemsOf, moneyOf, planMoney, readOrder, record, releaseStock, saveOrder, stateOf, takeStock, wantsMoney, withAttention, withoutAttention } from '../orders/common'
import type { OrderChange, OrderRow } from '../orders/common'

/*
 * The steps of an online payment. They are not in the registry, so nobody can call them by name: only `server/payments.ts`
 * does, which talks to the provider between them. Each step locks the order first, then the payment.
 */
const internal = { kind: 'write', quiet: true, permission: 'orders.write', risk: 'never' } as const

const MINUTE = 60 * 1000
/** Time a customer gets at the provider, also when they start right before the goods would be released. */
const PAY_TIME = 15 * MINUTE
/** After this, trying again does not hold the goods any longer. */
const LONGEST_HOLD = 4 * 60 * MINUTE
/** A second tap within this time gets the page that the first one opened. */
const SAME_TAP = 60 * 1000
/** A start that was never finished has given the customer no page to pay on. */
const START_TIME = 60 * 1000

type PaymentRow = typeof payments.$inferSelect

async function lockPayment(ctx: OperationContext, id: string): Promise<{ order: OrderRow, payment: PaymentRow }> {
  const [found] = await ctx.db.select({ number: orders.number }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).where(eq(payments.id, id))
  if (!found) throw new OperationError('not_found', 'There is no such payment.')
  const order = await readOrder(ctx, found.number, { lock: true })
  const [payment] = await ctx.db.select().from(payments).where(eq(payments.id, id)).for('update')
  return { order, payment: payment! }
}

/** Stores what is about to happen, before the provider is asked. After a crash a job finds it and looks what became of it. */
export const beginPayment = defineOperation({
  ...internal,
  name: 'payments.begin',
  description: 'Stores the intent of an online payment.',
  input: z.strictObject({ order: z.string() }),
  async run(ctx, { order: number }) {
    const order = await readOrder(ctx, number, { lock: true })
    if (order.paymentFlow !== 'online' || order.paymentState !== 'pending' || order.fulfilment === 'cancelled') {
      throw new OperationError('conflict', 'This order cannot be paid online now.', { reason: 'not_payable' })
    }
    const now = ctx.now.getTime()
    const recent = await ctx.db.select().from(payments).where(and(eq(payments.orderId, order.id), inArray(payments.state, ['starting', 'waiting'])))
    const open = recent.find(row => row.redirectUrl && now - row.createdAt.getTime() < SAME_TAP)
    if (open) return { type: 'open' as const, url: open.redirectUrl! }
    if (recent.some(row => row.state === 'starting' && now - row.createdAt.getTime() < START_TIME)) {
      throw new OperationError('conflict', 'The payment is being prepared.', { reason: 'payment_starting', retryAfterSeconds: 5 })
    }
    // The goods stay held while the customer pays, but not for as long as somebody keeps trying.
    const last = order.placedAt.getTime() + LONGEST_HOLD
    const holdUntil = new Date(Math.max(order.holdUntil!.getTime(), Math.min(now + PAY_TIME, last)))
    if (holdUntil.getTime() - now < 2 * MINUTE) throw new OperationError('conflict', 'The time for paying is over.', { reason: 'not_payable' })
    if (holdUntil > order.holdUntil!) await saveOrder(ctx, order.id, { holdUntil })

    const token = newToken('payment')
    ctx.markSecret(token)
    const [payment] = await ctx.db.insert(payments).values({
      orderId: order.id, driver: order.paymentDriver, flow: 'online', amount: order.total, currency: order.currency, state: 'starting',
      returnTokenHash: hashToken(token), createdAt: ctx.now,
    }).returning()
    await enqueue(ctx.db, 'payment.check', payment!.id, { payment: payment!.id }, new Date(now + 5 * MINUTE))
    return { type: 'new' as const, payment: payment!.id, driver: order.paymentDriver, amount: { amount: order.total, currency: order.currency }, token }
  },
})

/** The provider has a page for the customer. */
export const startedPayment = defineOperation({
  ...internal,
  name: 'payments.started',
  description: 'Records the reference and page of a payment at its provider.',
  input: z.strictObject({ payment: z.uuid(), reference: secretField('Reference at the provider'), url: secretField('Page to pay on') }),
  async run(ctx, { payment: id, reference, url }) {
    const { order, payment } = await lockPayment(ctx, id)
    if (payment.state !== 'starting' || order.paymentState !== 'pending' || order.fulfilment === 'cancelled') throw new OperationError('conflict', 'This payment was given up in the meantime.', { reason: 'not_payable' })
    await ctx.db.update(payments).set({ state: 'waiting', reference, redirectUrl: url }).where(eq(payments.id, id))
    await record(ctx, order.id, 'payment-started')
  },
})

/** Online payments of an order without a definite end. Nobody can have paid one that got no reference. */
export const openPayments = (ctx: ReviewContext, orderId: number, except?: string) => ctx.db.$count(payments, and(
  eq(payments.orderId, orderId), eq(payments.flow, 'online'), inArray(payments.state, ['starting', 'waiting']), isNotNull(payments.reference),
  except ? ne(payments.id, except) : undefined,
))

/** A claim that is older says nothing: whoever made it has got an answer or given up. */
const CLAIM_LIFE = 10 * MINUTE

/**
 * Asked right before the provider: whether this payment may be confirmed, which takes the money. Only for an order that
 * still wants it, and for one payment of it at a time: a second one waits until the first has an answer.
 */
export const claimPayment = defineOperation({
  ...internal,
  name: 'payments.claim',
  description: 'Decides whether a payment may be confirmed at its provider.',
  input: z.strictObject({ payment: z.uuid() }),
  async run(ctx, { payment: id }) {
    const { order, payment } = await lockPayment(ctx, id)
    if (!wantsMoney(order) || payment.closedAt) return { confirm: false }
    const other = await ctx.db.$count(payments, and(
      eq(payments.orderId, order.id), ne(payments.id, id), eq(payments.state, 'waiting'), gt(payments.captureAt, new Date(ctx.now.getTime() - CLAIM_LIFE)),
    ))
    if (other) return { confirm: false }
    await ctx.db.update(payments).set({ captureAt: ctx.now }).where(eq(payments.id, id))
    return { confirm: true }
  },
})

const outcome = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('paid'), transactionId: z.string().min(1).max(200) }),
  z.strictObject({ status: z.literal('failed'), reason: z.string().max(200) }),
  z.strictObject({ status: z.literal('pending') }),
  z.strictObject({ status: z.literal('unconfirmed') }),
])

/** Tries to take the goods. When it cannot, nothing of it stays, and the payment is still recorded. */
async function tryStock(ctx: OperationContext, order: OrderRow): Promise<boolean> {
  try {
    const items = await itemsOf(ctx, order.id)
    await ctx.db.transaction(tx => takeStock({ ...ctx, db: tx }, order, items))
    return true
  }
  catch (error) {
    if (error instanceof OperationError) return false
    throw error
  }
}

/** Marks an order whose customer may have paid. */
async function markUnclear(ctx: OperationContext, order: OrderRow) {
  if (order.attention.includes('payment-unclear')) return
  const change = { attention: withAttention(order, 'payment-unclear') }
  await saveOrder(ctx, order.id, change)
  await record(ctx, order.id, 'payment-unclear')
  ctx.audit({ target: order.number, before: stateOf(order), after: stateOf({ ...order, ...change }) })
}

/**
 * Applies what the provider said, once: whoever comes second finds the payment settled. A payment that had failed, or
 * whose order has ended, can still turn out to be paid.
 */
export const settlePayment = defineOperation({
  ...internal,
  name: 'payments.settle',
  description: 'Applies the answer of a payment provider.',
  input: z.strictObject({ payment: z.uuid(), result: outcome }),
  async run(ctx, { payment: id, result }) {
    const { order, payment } = await lockPayment(ctx, id)
    const save = (change: Partial<typeof payments.$inferInsert>) => ctx.db.update(payments).set({ checkedAt: ctx.now, ...change }).where(eq(payments.id, id))
    /** Open, and with a mark when nobody waits for it any more. */
    const reopen = async (change: Partial<typeof payments.$inferInsert>) => {
      await save({ ...change, state: 'waiting' })
      if (payment.state === 'failed' && order.fulfilment === 'cancelled') await markUnclear(ctx, order)
    }
    if (payment.state === 'paid') return { state: 'paid' as const }
    if (result.status === 'pending') {
      // Also after a refusal: somebody is at the bank after all.
      if (payment.closedAt) await save({})
      else await reopen({ captureAt: null })
      return { state: 'waiting' as const }
    }
    if (result.status === 'unconfirmed') {
      // Paid at the provider. While the order wants it, it is confirmed at the next look. Otherwise a person has to know, once.
      if (wantsMoney(order) && !payment.closedAt) {
        await reopen({})
      }
      else if (!payment.unneededAt) {
        await save({ state: 'waiting', unneededAt: ctx.now, failure: 'paid at the provider, and not confirmed: the order does not need it' })
        await markUnclear(ctx, order)
      }
      else {
        await save({})
      }
      return { state: 'unneeded' as const }
    }
    if (result.status === 'failed') {
      await save({ state: 'failed', failure: result.reason })
      if (payment.state !== 'failed') await record(ctx, order.id, 'payment-failed')
      if (order.attention.includes('payment-unclear') && !await openPayments(ctx, order.id)) {
        const change = { attention: withoutAttention(order, 'payment-unclear') }
        await saveOrder(ctx, order.id, change)
        ctx.audit({ target: order.number, before: stateOf(order), after: stateOf({ ...order, ...change }) })
      }
      return { state: 'failed' as const }
    }
    await save({ state: 'paid', transactionId: result.transactionId, failure: null, paidAt: ctx.now })
    const known = { ...order, attention: await openPayments(ctx, order.id) ? order.attention : withoutAttention(order, 'payment-unclear') }
    const goods = wantsMoney(known) && await tryStock(ctx, known)
    if (wantsMoney(known) && !goods) await releaseStock(ctx, order.id)
    const change = { attention: known.attention, ...planMoney(known, await moneyOf(ctx, order.id), goods) }
    await saveOrder(ctx, order.id, change)
    await record(ctx, order.id, 'paid', { amount: payment.amount })
    if (order.fulfilment === 'cancelled' && change.fulfilment === 'new') await record(ctx, order.id, 'reopened')
    ctx.audit({ target: order.number, before: stateOf(order), after: { ...stateOf({ ...order, ...change }), amount: payment.amount, transaction: result.transactionId } })
    return { state: 'paid' as const }
  },
})

/** For a payment that has had no definite answer for days. The mark goes when there is one, or when a person settles it. */
export const flagUnclear = defineOperation({
  ...internal,
  name: 'payments.flag-unclear',
  description: 'Marks the order of a payment that nobody could find out about.',
  input: z.strictObject({ payment: z.uuid() }),
  async run(ctx, { payment: id }) {
    const { order, payment } = await lockPayment(ctx, id)
    if (payment.state === 'waiting') await markUnclear(ctx, order)
  },
})

/**
 * Ends an order that was not paid in time and gives its goods back to the shop. Refuses while a payment is under way,
 * unless `force` says that there was time enough to ask. When the customer says that a transfer was sent and staff did not
 * look in time, only the goods are released: the order stays open and is marked.
 */
export const endHold = defineOperation({
  ...internal,
  name: 'orders.end-hold',
  description: 'Ends an order that was not paid in time.',
  input: z.strictObject({ order: z.int(), force: z.boolean() }),
  async run(ctx, { order: id, force }) {
    const [order] = await ctx.db.select().from(orders).where(eq(orders.id, id)).for('update')
    if (!order || order.paymentState !== 'pending' || order.fulfilment === 'cancelled' || !order.holdUntil) return { type: 'done' as const }
    if (order.holdUntil > ctx.now) return { type: 'later' as const, at: order.holdUntil }
    const open = await openPayments(ctx, id)
    if (open && !force) return { type: 'open' as const }
    await releaseStock(ctx, id)
    const sent = order.transferReference !== null
    const change: OrderChange = {
      stockState: 'none',
      holdUntil: null,
      ...sent
        ? { attention: withAttention(order, 'transfer-check') }
        : { paymentState: 'void', fulfilment: 'cancelled', cancelReason: 'unpaid', ...open && { attention: withAttention(order, 'payment-unclear') } },
    }
    await saveOrder(ctx, id, change)
    if (!sent) {
      await ctx.db.update(payments).set({ state: 'failed', failure: 'not paid in time' })
        .where(and(eq(payments.orderId, id), eq(payments.flow, 'transfer'), eq(payments.state, 'waiting')))
    }
    await record(ctx, id, sent ? 'hold-ended' : 'ended-unpaid')
    ctx.audit({ target: order.number, before: stateOf(order), after: stateOf({ ...order, ...change }) })
    return { type: 'done' as const }
  },
})

/** Compares the provider's list of paid and unconfirmed payments with those of the shop. Returns those to ask about at once. */
export const reconcilePayments = defineOperation({
  ...internal,
  name: 'payments.reconcile',
  description: 'Looks for payments that the provider has and the shop does not know about.',
  input: z.strictObject({ driver: z.string(), payments: z.array(z.strictObject({ reference: z.string(), amount: z.int().nullable(), site: z.string().nullable() })).max(10_000) }),
  async run(ctx, { driver, payments: list }) {
    const references = [...new Set(list.map(item => item.reference))]
    if (!references.length) return { known: 0, unknown: 0 }
    const known = await ctx.db.select().from(payments).where(and(eq(payments.driver, driver), inArray(payments.reference, references)))
    for (const payment of known) await enqueue(ctx.db, 'payment.check', payment.id, { payment: payment.id }, ctx.now)
    const strange = list.filter(item => !known.some(payment => payment.reference === item.reference))
    for (const { reference, amount, site } of strange) {
      await ctx.db.insert(unknownPayments).values({ driver, reference, amount, site, firstSeenAt: ctx.now, lastSeenAt: ctx.now })
        .onConflictDoUpdate({ target: [unknownPayments.driver, unknownPayments.reference], set: { lastSeenAt: ctx.now } })
    }
    return { known: known.length, unknown: strange.length }
  },
})
