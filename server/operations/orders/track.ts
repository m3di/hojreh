import { timingSafeEqual } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { deliveryMoney } from '../../../shared/delivery'
import { maskPhone, normalizePhone } from '../../../shared/contact'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { normalizeDigits } from '../../../shared/digits'
import { readOrderNumber } from '../../../shared/orders'
import { orderPath } from '../../../shared/paths'
import { personalField, secretField } from '../../../shared/private-fields'
import { settingsDocument } from '../../../shared/settings'
import { afterWorkingDays } from '../../../shared/selling'
import { provinceName } from '../../../shared/regions'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import { orderEvents, orders, payments, settings } from '../../db/schema'
import { getConfig } from '../../runtime'
import { money } from '../catalog/listing'
import { readerFor } from '../catalog/storefront'
import { defineOperation } from '../define'
import type { ReviewContext } from '../define'
import { OperationError } from '../errors'
import { loadMedia, publicMedia } from '../media/view'
import { transferInstructions } from '../payments/methods'
import { readSelling } from '../selling'
import { readDocumentRow } from '../document-row'
import { itemsOf, orderKey, readOrder, record, saveOrder, withAttention } from './common'
import type { OrderChange, OrderRow } from './common'
import { orderField } from './read'

/** The same answer for everything that does not fit, so that nobody learns which orders exist. */
const nothing = () => new OperationError('not_found', 'There is no order with these details.')

const linkFields = {
  number: z.string().max(40),
  key: secretField('The secret part of the customer\'s link', { max: 100 }),
}

/** Reads an order for whoever has its link. */
export async function openOrder(ctx: ReviewContext, { number: typed, key }: { number: string, key: string }, lock = false): Promise<OrderRow> {
  const number = readOrderNumber(typed)
  if (!number) throw nothing()
  const [expected, given] = [Buffer.from(orderKey(number)), Buffer.from(key)]
  // Checked before the database is asked: a wrong key takes as long for an order that exists.
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw nothing()
  const query = ctx.db.select().from(orders).where(eq(orders.number, number))
  const [row] = await (lock ? query.for('update') : query)
  if (!row) throw nothing()
  return row
}

/** What a customer sees of the history. Notes, names of staff and problems with a payment stay inside. */
const SHOWN = new Set(['placed', 'paid', 'preparing', 'shipped', 'delivered', 'cancelled', 'ended-unpaid', 'reopened', 'refunded', 'transfer-sent'])

export const trackOrder = defineOperation({
  name: 'orders.track',
  description: 'An order for whoever has its link. The link can be passed on, so it shows neither the whole phone number nor the street.',
  kind: 'read',
  input: z.strictObject({ ...linkFields, language: z.enum(LANGUAGE_CODES) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language, ...link }) {
    const reader = await readerFor(ctx, language)
    const order = await openOrder(ctx, link)
    const text = (value: Translated) => pickTranslation(value, reader.language, reader.fallback)
    const items = await itemsOf(ctx, order.id)
    const pictures = publicMedia(await loadMedia(ctx, items.map(item => item.imageId)), reader.language, reader.fallback)
    const events = await ctx.db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id)).orderBy(orderEvents.id)
    const tries = await ctx.db.select({ state: payments.state, url: payments.redirectUrl }).from(payments)
      .where(and(eq(payments.orderId, order.id), eq(payments.flow, 'online'))).orderBy(payments.createdAt)
    const pending = order.paymentState === 'pending' && order.fulfilment !== 'cancelled'
    return {
      number: order.number,
      placedAt: order.placedAt,
      paymentState: order.paymentState,
      fulfilment: order.fulfilment,
      cancelReason: order.cancelReason,
      /** Paid, but something has to be sorted out by the shop first. */
      onHold: order.attention.some(item => item === 'paid-without-stock' || item === 'refund-due' || (item === 'payment-unclear' && order.fulfilment === 'cancelled')),
      /** Placed with a way to pay that moves no real money. */
      test: order.test,
      endsAt: pending && order.transferReference === null ? order.holdUntil : null,
      payment: {
        name: text(order.paymentName),
        flow: order.paymentFlow,
        /** Whether the button for paying makes sense now. */
        canPay: pending && order.paymentFlow === 'online',
        /** Of the last try. `waiting`: the provider has not said yet. */
        last: tries.at(-1)?.state ?? null,
        instructions: pending && order.paymentFlow === 'transfer'
          ? (await transferInstructions(ctx, order.paymentDriver)).map(item => ({ label: text(item.label), value: text(item.value) }))
          : [],
        transferSent: order.transferReference !== null,
        /** Also when the order has ended: the money may have been sent before, or too late. */
        canSendReference: order.paymentFlow === 'transfer' && (order.paymentState === 'pending' || order.paymentState === 'void'),
      },
      items: items.map(item => ({
        title: text(item.title),
        options: item.options.map(option => ({ name: text(option.name), label: text(option.label) })),
        image: pictures.image(item.imageId),
        quantity: item.quantity,
        price: money(item.unitPrice),
        total: money(item.unitPrice * item.quantity),
      })),
      subtotal: money(order.subtotal),
      discount: order.discountCode === null ? null : { code: order.discountCode, amount: money(order.discount) },
      delivery: { name: text(order.deliveryName), price: deliveryMoney(order.deliveryPrice, order.deliveryCollect) },
      total: money(order.total),
      customer: { name: order.name, phone: maskPhone(order.phone), city: order.address.city, province: provinceName(order.address.country, order.address.province, language) },
      shipping: { carrier: order.carrier, trackingCode: order.trackingCode, trackingUrl: order.trackingUrl },
      timeline: events.filter(event => SHOWN.has(event.type)).map(({ at, type }) => ({ at, type })),
    }
  },
})

export const findOrder = defineOperation({
  name: 'orders.find',
  description: 'The link of an order for a customer who knows its number and the phone number it was placed with.',
  kind: 'read',
  input: z.strictObject({ number: z.string().max(40), phone: personalField(z.string().max(40)) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { number: typed, phone: typedPhone }) {
    const [number, phone] = [readOrderNumber(typed), normalizePhone(typedPhone)]
    const [row] = await ctx.db.select({ number: orders.number }).from(orders).where(and(eq(orders.number, number ?? ''), eq(orders.phone, phone ?? '')))
    if (!row) throw nothing()
    return { number: row.number, key: orderKey(row.number) }
  },
})

const REFERENCE = /^[\p{L}\p{N}][\p{L}\p{N}/ -]{3,39}$/u

export const sendTransferReference = defineOperation({
  name: 'orders.send-transfer-reference',
  description: 'The customer says that a transfer was sent, with its reference. The goods are held for some working days more, for staff to look. '
    + 'For an order that has ended it only marks the order.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({
    ...linkFields,
    reference: personalField(z.string().max(80).transform(value => normalizeDigits(value).trim())),
  }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { reference, ...link }) {
    const order = await openOrder(ctx, link, true)
    if (order.paymentFlow !== 'transfer' || (order.paymentState !== 'pending' && order.paymentState !== 'void')) {
      throw new OperationError('conflict', 'This order is not waiting for a transfer.', { reason: 'not_payable' })
    }
    if (!REFERENCE.test(reference)) throw new OperationError('invalid_input', 'Not a reference.', { issues: [{ path: 'reference', code: 'custom', message: '4 to 40 letters and digits' }] })
    if (order.transferReference === reference) return { sent: true }
    const change: OrderChange = { transferReference: reference }
    if (order.fulfilment === 'cancelled') {
      change.attention = withAttention(order, 'transfer-check')
    }
    else if (order.transferReference === null) {
      // The job of the first hold finds the new end by itself. Correcting the reference does not hold the goods longer.
      const { hold, workingDays } = await readSelling(ctx)
      change.holdUntil = afterWorkingDays(ctx.now, hold.checkDays, workingDays, (await readDocumentRow(ctx, settings, settingsDocument)).doc.timeZone)
    }
    await saveOrder(ctx, order.id, change)
    await record(ctx, order.id, 'transfer-sent')
    ctx.audit({ target: order.number, before: { transferSent: order.transferReference !== null }, after: { transferSent: true } })
    return { sent: true }
  },
})

/** For the page to pay on: which order the link belongs to, once the key is checked. */
export const payableOrder = defineOperation({
  name: 'orders.check-link',
  description: 'Checks a customer\'s link.',
  kind: 'read',
  input: z.strictObject(linkFields),
  permission: 'public',
  risk: 'direct',
  run: async (ctx, link) => ({ number: (await openOrder(ctx, link)).number }),
})

/** The customer's link, for staff to pass on. It opens the order for whoever has it. */
export const getOrderLink = defineOperation({
  name: 'orders.get-link',
  description: 'The address where the customer follows an order. Whoever has it can see the order.',
  kind: 'read',
  input: z.strictObject({ order: orderField }),
  permission: 'customers.read',
  risk: 'direct',
  async run(ctx, { order }) {
    const { number, language } = await readOrder(ctx, order)
    return { url: `${getConfig().url}${orderPath(language, number, orderKey(number))}` }
  },
})

export const orderCustomerOperations = [trackOrder, findOrder, sendTransferReference, payableOrder, getOrderLink] as const
