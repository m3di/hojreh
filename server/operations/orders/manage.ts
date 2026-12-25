import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import { z } from 'zod'
import { ATTENTION, MONEY_ATTENTION, RESOLUTIONS } from '../../../shared/orders'
import { isPlainAddress, PLAIN_ADDRESS } from '../../../shared/links'
import { personalField } from '../../../shared/private-fields'
import { toReference } from '../../../shared/references'
import { orders, payments, refunds } from '../../db/schema'
import { actorLabel } from '../actor'
import { CURRENCY, priceField } from '../catalog/inputs'
import type { Attention } from '../../../shared/orders'
import type { AuditEntry, OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import {
  existingVariants, goodsAreThere, isOpen, isPaidAtProvider, itemsOf, moneyOf, paidStateFor, planMoney, readOrder, record, releaseStock, returnStock, saveOrder, stateOf, takeStock,
  wantsMoney, withAttention, withoutAttention,
} from './common'
import type { OrderChange, OrderItemRow, OrderRow } from './common'
import { orderField } from './read'
import { checkPayment } from '../../payments'
import { getDb, getDriver, getConfig, runOperation } from '../../runtime'
import { enqueue } from '../../jobs/queue'
import { markOfOpen, withOpenMark } from '../payments/settle'

const noteField = personalField(z.string().trim().max(1000)).optional().describe('For staff only. Customers never see it')

const refuse = (order: OrderRow, message: string, reason: string) =>
  new OperationError('conflict', `${order.number} ${message}`, { reason, ...stateOf(order) })

const settled = (order: OrderRow) => ['paid', 'part-refunded', 'on-delivery'].includes(order.paymentState)

/** Checks that an order may go on its way, or a step further. */
function requireReady(order: OrderRow, from: OrderRow['fulfilment'][]) {
  if (!settled(order)) throw refuse(order, 'is not paid, so it cannot be sent.', 'not_paid')
  if (!from.includes(order.fulfilment)) throw refuse(order, `is ${order.fulfilment} already.`, 'wrong_state')
  if (order.stockState !== 'taken') throw refuse(order, 'has no goods set aside. See its attention.', 'no_stock')
}

async function apply(ctx: OperationContext, order: OrderRow, change: OrderChange, event: { type: string, data?: Record<string, unknown>, note?: string }, extra: object = {}) {
  await saveOrder(ctx, order.id, change)
  await record(ctx, order.id, event.type, event.data, event.note)
  const next = { ...order, ...change }
  ctx.audit({ target: order.number, before: stateOf(order), after: { ...stateOf(next), ...extra } })
  return { number: order.number, ...stateOf(next) }
}

const write = { kind: 'write', permission: 'orders.write', risk: 'direct' } as const

export const prepareOrder = defineOperation({
  ...write,
  name: 'orders.prepare',
  description: 'Marks a paid order, or one to be paid on delivery, as being prepared. The customer sees it.',
  destructive: false,
  input: z.strictObject({ order: orderField, note: noteField }),
  async run(ctx, { order: number, note }) {
    const order = await readOrder(ctx, number, { lock: true })
    requireReady(order, ['new'])
    return apply(ctx, order, { fulfilment: 'preparing' }, { type: 'preparing', note })
  },
})

export const shipOrder = defineOperation({
  ...write,
  name: 'orders.ship',
  description: 'Marks an order as sent, with the carrier, tracking code and link if there are any. The customer sees them. Send it again to correct them.',
  destructive: false,
  input: z.strictObject({
    order: orderField,
    carrier: z.string().trim().min(1).max(80).optional().describe('Such as Post'),
    trackingCode: z.string().trim().min(1).max(80).optional(),
    trackingUrl: z.url({ protocol: /^https$/ }).max(500).refine(isPlainAddress, PLAIN_ADDRESS).optional().describe('An https address where the customer can follow the parcel'),
    note: noteField,
  }),
  async run(ctx, { order: number, carrier, trackingCode, trackingUrl, note }) {
    const order = await readOrder(ctx, number, { lock: true })
    requireReady(order, ['new', 'preparing', 'shipped'])
    const sent = { carrier: carrier ?? null, trackingCode: trackingCode ?? null, trackingUrl: trackingUrl ?? null }
    return apply(ctx, order, { fulfilment: 'shipped', ...sent }, { type: order.fulfilment === 'shipped' ? 'tracking-changed' : 'shipped', note }, sent)
  },
})

export const deliverOrder = defineOperation({
  ...write,
  name: 'orders.deliver',
  description: 'Marks an order as delivered. For one that is paid on delivery this says nothing about the money: orders.collect-cash records that, and also delivers.',
  input: z.strictObject({ order: orderField, note: noteField }),
  async run(ctx, { order: number, note }) {
    const order = await readOrder(ctx, number, { lock: true })
    requireReady(order, ['new', 'preparing', 'shipped'])
    return apply(ctx, order, { fulfilment: 'delivered' }, { type: 'delivered', note })
  },
})

/** Records money that a person has seen arrive. */
async function receive(ctx: OperationContext, order: OrderRow, reference: string | null) {
  const change = { state: 'paid' as const, paidAt: ctx.now, transactionId: reference, failure: null }
  const { rowCount } = await ctx.db.update(payments).set(change).where(and(eq(payments.orderId, order.id), eq(payments.driver, order.paymentDriver), inArray(payments.state, ['waiting', 'failed'])))
  if (rowCount !== 1) throw new Error(`${order.number} has ${rowCount} payments that wait for a person`)
}

export const addOrderNote = defineOperation({
  ...write,
  name: 'orders.add-note',
  description: 'Adds a note for staff to the history of an order. Customers never see it.',
  destructive: false,
  input: z.strictObject({ order: orderField, note: personalField(z.string().trim().min(1).max(1000)) }),
  async run(ctx, { order: number, note }) {
    const order = await readOrder(ctx, number, { lock: true })
    await record(ctx, order.id, 'note', {}, note)
    ctx.audit({ target: number, after: { note } })
    return { number }
  },
})

// With approval. Each has one function that works out the change, so that the review shows exactly what happens.

const goods = (items: OrderItemRow[]) => items.map(({ variantId, quantity }) => ({ variant: toReference('V', variantId), quantity }))

const orderFacts = async (ctx: ReviewContext, number: string) =>
  ({ summary: [{ name: 'total', value: (await readOrder(ctx, number)).total, kind: 'money' as const }] })

async function planClear(ctx: ReviewContext, { order: number, attention, resolution, note }: z.output<typeof clearInput>) {
  const order = await readOrder(ctx, number, { lock: true })
  if (!order.attention.includes(attention)) throw refuse(order, `does not have ${attention}.`, 'wrong_state')
  if (!MONEY_ATTENTION.includes(attention)) {
    if (resolution) throw new OperationError('invalid_input', `${attention} is not about money that is owed, so leave out resolution.`, { reason: 'no_resolution_needed' })
  }
  else if (attention === 'transfer-check' && order.paymentState === 'pending') {
    throw refuse(order, 'still waits for the transfer. Use orders.confirm-transfer when the money is there, or orders.cancel.', 'transfer_open')
  }
  else if (!resolution) {
    throw refuse(order, `may have a customer's money, so ${attention} only goes with a resolution. Money that was sent back belongs in orders.record-refund`
      + `${attention === 'paid-without-stock' ? ', and orders.reopen takes the order up again once the goods are there' : ''}.`, 'money_open')
  }
  else if (['refund-due', 'paid-twice', 'paid-without-stock'].includes(attention)) {
    // The shop has this money in its books, so it cannot be explained away.
    if (resolution !== 'agreed-with-customer') throw refuse(order, 'has money that was paid. Record what was sent back with orders.record-refund.', 'money_open')
  }
  if (resolution === 'nothing-was-paid' && (await ctx.db.select().from(payments).where(eq(payments.orderId, order.id))).some(isPaidAtProvider)) {
    throw refuse(order, 'has a payment that was made, says its provider. So it was returned, or something was agreed with the customer.', 'paid_at_provider')
  }
  if (resolution === 'agreed-with-customer' && !note) {
    throw new OperationError('invalid_input', 'Say in note what was agreed.', { issues: [{ path: 'note', code: 'custom', message: 'Needed with agreed-with-customer' }] })
  }
  const change: OrderChange = { attention: withoutAttention(order, attention) }
  const entries: AuditEntry[] = [{
    target: number,
    before: stateOf(order),
    after: { ...stateOf({ ...order, ...change }), ...resolution && { resolution }, ...note && { note } },
  }]
  return { order, change, entries }
}

const clearInput = z.strictObject({
  order: orderField,
  attention: z.enum(ATTENTION),
  resolution: z.enum(RESOLUTIONS).optional().describe(
    `Needed for ${MONEY_ATTENTION.join(', ')}. nothing-was-paid: somebody has looked at the account or the provider's panel; refused when the provider says that the customer paid. provider-returned-it: the provider gave the money back. `
    + 'agreed-with-customer: the customer keeps something else for it; say what in note'),
  note: noteField,
})

export const clearAttention = defineOperation({
  ...write,
  name: 'orders.clear-attention',
  description: 'Records that a person has dealt with something that orders.get lists under attention. While money may be owed it is refused without a resolution: '
    + 'use orders.record-refund, orders.check-payment or orders.confirm-transfer first.',
  risk: 'approval',
  input: clearInput,
  review: async (ctx, input) => (await planClear(ctx, input)).entries,
  facts: (ctx, { order }) => orderFacts(ctx, order),
  async run(ctx, input) {
    const { order, change, entries } = await planClear(ctx, input)
    const { attention, resolution, note } = input
    // The provider is still asked about these now and then, in case the resolution was wrong.
    if (attention === 'payment-unclear' || attention === 'payment-open') {
      await ctx.db.update(payments).set({ state: 'failed', failure: `closed by a person: ${resolution}`, closedAt: ctx.now })
        .where(and(eq(payments.orderId, order.id), eq(payments.flow, 'online'), inArray(payments.state, ['starting', 'waiting'])))
    }
    await saveOrder(ctx, order.id, change)
    await record(ctx, order.id, 'attention-cleared', { attention, ...resolution && { resolution } }, note)
    entries.forEach(entry => ctx.audit(entry))
    return { number: order.number, ...stateOf({ ...order, ...change }) }
  },
})

async function planCash(ctx: ReviewContext, number: string) {
  const order = await readOrder(ctx, number, { lock: true })
  if (order.paymentState !== 'on-delivery') throw refuse(order, 'has no money to collect on delivery.', 'wrong_state')
  if (order.fulfilment !== 'delivered') requireReady(order, ['new', 'preparing', 'shipped'])
  const change: OrderChange = { paymentState: 'paid', fulfilment: 'delivered' }
  const entries: AuditEntry[] = [{ target: number, before: stateOf(order), after: { ...stateOf({ ...order, ...change }), amount: order.total } }]
  return { order, change, entries }
}

export const collectCash = defineOperation({
  ...write,
  name: 'orders.collect-cash',
  description: 'Records that the money of an order paid on delivery was received, and that the order is delivered. Only somebody who has the money can know.',
  risk: 'approval',
  input: z.strictObject({ order: orderField }),
  review: async (ctx, { order }) => (await planCash(ctx, order)).entries,
  facts: (ctx, { order }) => orderFacts(ctx, order),
  async run(ctx, { order: number }) {
    const { order, change, entries } = await planCash(ctx, number)
    await receive(ctx, order, null)
    await saveOrder(ctx, order.id, change)
    if (order.fulfilment !== 'delivered') await record(ctx, order.id, 'delivered')
    await record(ctx, order.id, 'collected', { amount: order.total })
    entries.forEach(entry => ctx.audit(entry))
    return { number, ...stateOf({ ...order, ...change }) }
  },
})

async function planTransfer(ctx: ReviewContext, number: string) {
  const order = await readOrder(ctx, number, { lock: true })
  if (order.paymentFlow !== 'transfer') throw refuse(order, 'is not paid by transfer.', 'wrong_method')
  if (order.paymentState !== 'pending' && order.paymentState !== 'void') throw refuse(order, `is not waiting for a transfer: its payment is ${order.paymentState}.`, 'wrong_state')
  const there = wantsMoney(order) && await goodsAreThere(ctx, order, await itemsOf(ctx, order.id))
  const change = planMoney({ ...order, attention: withoutAttention(order, 'transfer-check') }, { paid: order.total, refunded: 0, kept: order.total }, there)
  change.attention ??= withoutAttention(order, 'transfer-check')
  const entries: AuditEntry[] = [{
    target: number,
    before: { ...stateOf(order), stock: order.stockState },
    after: { ...stateOf({ ...order, ...change }), stock: change.stockState ?? order.stockState, amount: order.total },
  }]
  return { order, there, change, entries }
}

export const confirmTransfer = defineOperation({
  ...write,
  name: 'orders.confirm-transfer',
  description: 'Records that the money of a bank transfer has arrived. Only somebody who has seen it on the account can know. Also for an order that has ended: '
    + 'it is taken up again when its goods are still there, and otherwise marked paid-without-stock. One that staff cancelled stays cancelled, with refund-due.',
  risk: 'approval',
  input: z.strictObject({ order: orderField }),
  review: async (ctx, { order }) => (await planTransfer(ctx, order)).entries,
  facts: async (ctx, { order }) => ({ ...await orderFacts(ctx, order), notes: ['own-bank-app'] }),
  async run(ctx, { order: number }) {
    const { order, there, change, entries } = await planTransfer(ctx, number)
    await receive(ctx, order, order.number)
    if (there) await takeStock(ctx, order, await itemsOf(ctx, order.id))
    else await releaseStock(ctx, order.id)
    await saveOrder(ctx, order.id, change)
    await record(ctx, order.id, 'paid', { amount: order.total })
    if (order.fulfilment === 'cancelled' && change.fulfilment === 'new') await record(ctx, order.id, 'reopened')
    entries.forEach(entry => ctx.audit(entry))
    return { number, ...stateOf({ ...order, ...change }) }
  },
})

const cancelInput = z.strictObject({
  order: orderField,
  restock: z.boolean().default(true).describe('Put the goods back into the stock. false when they are lost or damaged'),
  nothingArrived: z.literal(true).optional().describe('Only when the customer said that a transfer was sent, and somebody has looked at the account and it is not there. Without it the order keeps the mark transfer-check'),
  note: noteField,
})

async function planCancel(ctx: ReviewContext, { order: number, restock, nothingArrived }: z.output<typeof cancelInput>) {
  const order = await readOrder(ctx, number, { lock: true })
  if (!isOpen(order.fulfilment)) throw refuse(order, `is ${order.fulfilment}, so it cannot be cancelled.`, 'wrong_state')
  const isTransferOpen = order.paymentState === 'pending' && order.transferReference !== null
  if (nothingArrived && !isTransferOpen) throw refuse(order, 'does not wait for a transfer that the customer has sent, so leave out nothingArrived.', 'wrong_state')
  const items = await itemsOf(ctx, order.id)
  const existing = await existingVariants(ctx, items)
  const { kept } = await moneyOf(ctx, order.id)
  // Money that may be on its way stays in sight.
  const marks: Attention[] = [
    ...isTransferOpen && !nothingArrived ? ['transfer-check' as const] : [],
    ...kept > 0 ? ['refund-due' as const] : [],
  ]
  const gone: Attention[] = [...kept > 0 ? ['late-payment' as const, 'paid-without-stock' as const] : [], ...nothingArrived ? ['transfer-check' as const] : []]
  const change: OrderChange = {
    fulfilment: 'cancelled',
    cancelReason: 'staff',
    stockState: 'none',
    holdUntil: null,
    paymentState: order.paymentState === 'pending' || order.paymentState === 'on-delivery' ? 'void' : order.paymentState,
    attention: withAttention({ attention: withoutAttention({ attention: withOpenMark(order, await markOfOpen(ctx, order)) }, ...gone) }, ...marks),
  }
  const taken = order.stockState === 'taken' ? items : []
  const back = restock ? taken.filter(item => existing.has(item.variantId)) : []
  const lost = taken.filter(item => !back.includes(item))
  const entries: AuditEntry[] = [{
    target: number,
    before: { ...stateOf(order), stock: order.stockState },
    after: { ...stateOf({ ...order, ...change }), stock: lost.length && !restock ? 'lost' : 'none', returned: goods(back), ...lost.length && { notReturned: goods(lost) }, ...nothingArrived && { resolution: 'nothing-was-paid' }, toRefund: kept },
  }]
  return { order, back, change, entries }
}

export const cancelOrder = defineOperation({
  ...write,
  name: 'orders.cancel',
  description: 'Cancels an order that is not delivered yet, and puts its goods back into the stock. It moves no money: when the order is paid, '
    + 'somebody has to send the money back and record it with orders.record-refund. When a payment may still arrive, the order is marked.',
  risk: 'approval',
  input: cancelInput,
  review: async (ctx, input) => (await planCancel(ctx, input)).entries,
  facts: async (ctx, { order }, [change]) => ({ ...await orderFacts(ctx, order), notes: (change?.after as { notReturned?: unknown } | undefined)?.notReturned ? ['goods-not-returned'] : [] }),
  async run(ctx, input) {
    const { order, back, change, entries } = await planCancel(ctx, input)
    await releaseStock(ctx, order.id)
    if (back.length) await returnStock(ctx, order, back)
    await saveOrder(ctx, order.id, change)
    // An online payment that is still open stays: it may turn out to be paid, and then has to go back.
    await ctx.db.update(payments).set({ state: 'failed', failure: 'order cancelled' }).where(and(eq(payments.orderId, order.id), eq(payments.state, 'waiting'), ne(payments.flow, 'online')))
    await record(ctx, order.id, 'cancelled', input.nothingArrived ? { resolution: 'nothing-was-paid' } : {}, input.note)
    entries.forEach(entry => ctx.audit(entry))
    return { number: order.number, ...stateOf({ ...order, ...change }) }
  },
})

const refundInput = z.strictObject({
  order: orderField,
  amount: priceField.min(1),
  refundedBefore: z.int().min(0).describe('`refunded` as orders.get showed it. The record is refused if another refund was added since, so that none is recorded twice'),
  reference: z.string().trim().min(1).max(80).optional().describe('Of the transfer that sent the money back. No customer data'),
  note: noteField,
})

async function planRefund(ctx: ReviewContext, { order: number, amount, refundedBefore, reference }: z.output<typeof refundInput>) {
  const order = await readOrder(ctx, number, { lock: true })
  const money = await moneyOf(ctx, order.id)
  if (money.refunded !== refundedBefore) {
    throw new OperationError('conflict', `${number} has ${money.refunded} rials refunded, not ${refundedBefore}. Read it again.`, { reason: 'refund_changed', refunded: money.refunded })
  }
  if (amount > money.kept) throw new OperationError('conflict', `${number} has only ${money.kept} rials that can be refunded.`, { reason: 'too_much', refundable: money.kept })
  const after = { paid: money.paid, refunded: money.refunded + amount, kept: money.kept - amount }
  const owed = order.fulfilment === 'cancelled' ? 0 : order.total
  const change: OrderChange = {
    paymentState: paidStateFor(order.total, after),
    attention: after.kept <= owed ? withoutAttention(order, 'refund-due', 'paid-twice', ...after.kept <= 0 ? ['paid-without-stock' as const, 'late-payment' as const] : []) : order.attention,
  }
  const entries: AuditEntry[] = [{
    target: number,
    before: { ...stateOf(order), refunded: money.refunded },
    after: { ...stateOf({ ...order, ...change }), refunded: after.refunded, ...reference && { reference } },
  }]
  return { order, change, entries }
}

export const recordRefund = defineOperation({
  ...write,
  name: 'orders.record-refund',
  description: 'Records money that somebody has sent back to a customer. It moves no money itself, and does not cancel the order.',
  risk: 'approval',
  input: refundInput,
  review: async (ctx, input) => (await planRefund(ctx, input)).entries,
  facts: async (ctx, { order, amount }) => ({ summary: [{ name: 'refund', value: amount, kind: 'money' }, ...(await orderFacts(ctx, order)).summary] }),
  async run(ctx, input) {
    const { order, change, entries } = await planRefund(ctx, input)
    await ctx.db.insert(refunds).values({ orderId: order.id, amount: input.amount, reference: input.reference ?? null, at: ctx.now, actorLabel: actorLabel(ctx.actor) })
    await saveOrder(ctx, order.id, change)
    await record(ctx, order.id, 'refunded', { amount: input.amount, currency: CURRENCY }, input.note)
    entries.forEach(entry => ctx.audit(entry))
    return { number: order.number, ...stateOf({ ...order, ...change }) }
  },
})

export const reopenOrder = defineOperation({
  ...write,
  name: 'orders.reopen',
  description: 'Lets a paid order without goods go on, once they are in stock again: takes them out of the stock and removes the mark. '
    + 'Also after paid-without-stock was closed as agreed. An order that staff cancelled stays cancelled.',
  input: z.strictObject({ order: orderField, note: noteField }),
  async run(ctx, { order: number, note }) {
    const order = await readOrder(ctx, number, { lock: true })
    // Sent or delivered orders have had their goods, and those that staff cancelled gave them back.
    const lacksGoods = order.stockState === 'none' && (order.fulfilment === 'cancelled' ? order.cancelReason === 'unpaid' : order.fulfilment === 'new')
    if (!lacksGoods || order.paymentState !== 'paid') throw refuse(order, 'is not a paid order that waits for goods.', 'wrong_state')
    await takeStock(ctx, order, await itemsOf(ctx, order.id))
    return apply(ctx, order, { fulfilment: 'new', cancelReason: null, stockState: 'taken', attention: withoutAttention(order, 'paid-without-stock') }, { type: 'reopened', note })
  },
})

/** Outside the transaction, since the provider is asked. Each answer is applied in one of its own, as the job does. */
export const checkOrderPayment = defineOperation({
  ...write,
  name: 'orders.check-payment',
  description: 'Asks the payment provider now what became of the online payments of an order that are not confirmed, and applies the answer. '
    + 'Use it for payment-unclear, and for payment-open when the customer says that they paid. unneeded: the customer has paid, and the shop has not taken the money since the order does not need it. unclear: the provider gave no usable answer, or contradicts itself.',
  destructive: false,
  input: z.strictObject({ order: orderField }),
  async prepare({ now }, { order: number }) {
    const db = getDb()
    const open = await db.select({ id: payments.id }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(eq(orders.number, number), eq(payments.flow, 'online'), ne(payments.state, 'paid'), isNotNull(payments.reference))).orderBy(payments.createdAt)
    const services = { db, run: runOperation, url: getConfig().url, driver: (id: string, options?: { evenDisabled?: boolean }) => getDriver('payment', id, options) }
    const answers = []
    // The newest are the likeliest. A customer who tried more often than this can be asked about again.
    for (const { id } of open.slice(-5)) answers.push({ id, answer: await checkPayment(services, id, now) })
    return answers
  },
  async run(ctx, { order: number }, checked) {
    const order = await readOrder(ctx, number, { lock: true })
    if (!checked.length) throw refuse(order, 'has no online payment to ask about.', 'no_payment')
    for (const { id, answer } of checked) if (answer !== 'paid') await enqueue(ctx.db, 'payment.check', id, { payment: id }, new Date(ctx.now.getTime() + 60 * 60 * 1000))
    const answers = checked.map(item => item.answer)
    await record(ctx, order.id, 'payment-checked', { answers })
    ctx.audit({ target: number, after: { ...stateOf(order), answers } })
    return { number, answers, ...stateOf(order) }
  },
})

export const orderWriteOperations = [
  prepareOrder, shipOrder, deliverOrder, collectCash, addOrderNote, checkOrderPayment, clearAttention, confirmTransfer, cancelOrder, recordRefund, reopenOrder,
] as const
