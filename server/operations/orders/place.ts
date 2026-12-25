import { and, eq, gt, inArray, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { CONTACT_LENGTH, readContact } from '../../../shared/contact'
import type { Contact, ContactField } from '../../../shared/contact'
import { deliveryPrice, isCollected, serves } from '../../../shared/delivery'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { personalField, secretField } from '../../../shared/private-fields'
import { PROVINCES } from '../../../shared/regions'
import type { Selling } from '../../../shared/selling'
import { raiseAlert } from '../../alerts/raise'
import { baskets, basketItems, orderItems, orders, payments, stockReservations } from '../../db/schema'
import { enqueue } from '../../jobs/queue'
import { newReference } from '../../security/tokens'
import { CURRENCY } from '../catalog/inputs'
import { coverImages } from '../catalog/products'
import { readerFor } from '../catalog/storefront'
import { defineOperation } from '../define'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'
import { paymentMethods } from '../payments/methods'
import { basketView, checkAmount, findBasket, fingerprintOf, isChanged, loadBasket } from './basket'
import { orderKey, record, takeStock } from './common'

const basketField = secretField('The visitor\'s basket token, from its cookie', { max: 200 }).nullable()

export const getCheckout = defineOperation({
  name: 'checkout.get',
  description: 'What a visitor needs to order: the basket, where the shop delivers and how it can be paid.',
  kind: 'read',
  input: z.strictObject({ basket: basketField, language: z.enum(LANGUAGE_CODES) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language }) {
    const reader = await readerFor(ctx, language)
    const basket = await loadBasket(ctx, await findBasket(ctx, token))
    const view = await basketView(ctx, basket, reader)
    const countries = [...new Set(view.delivery.flatMap(method => method.regions.map(region => region.country)))]
    const methods = await paymentMethods(ctx, 0)
    return {
      basket: view,
      countries: countries.map(code => ({
        code,
        provinces: PROVINCES[code]?.filter(({ id }) => view.delivery.some(method => serves(method.regions, code, id)))
          .map(({ id, name }) => ({ id, name: name[language] })).sort((a, b) => a.name.localeCompare(b.name, language)) ?? null,
      })),
      payment: methods.map(({ id, name, flow, test, driver }) => ({ id, name: name[language], flow, test, maxAmount: driver.maxAmount ?? null })),
    }
  },
})

/** Field by field in `readContact`, so that all problems are told at once. Here only sizes, to keep nonsense out. */
const contactField = personalField(z.strictObject(Object.fromEntries(
  Object.entries(CONTACT_LENGTH).map(([field, most]) => [field, z.string().max(most * 2).default('')]),
) as Record<ContactField, z.ZodDefault<z.ZodString>>))

function checkContact(input: Record<ContactField, string>): Contact {
  const { contact, wrong } = readContact(input)
  if (!wrong.length) return contact
  throw new OperationError('invalid_input', 'Some details of the customer are missing or wrong.', {
    issues: wrong.map(field => ({ path: `contact.${field}`, code: 'custom', message: 'Missing or not valid' })),
  })
}

/** A number nobody has. They are random, so two alike are possible, if hardly. */
async function insertOrder(ctx: OperationContext, values: Omit<typeof orders.$inferInsert, 'number'>) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [row] = await ctx.db.insert(orders).values({ ...values, number: newReference('O') }).onConflictDoNothing({ target: orders.number }).returning()
    if (row) return row
  }
  throw new Error('No free order number was found')
}

/** Unpaid orders hold goods that others could buy, so nobody gets many at a time. */
async function checkOpenOrders(ctx: OperationContext, { limits }: Selling, phone: string, source: string | null) {
  if (limits.openPerPhone) {
    // Two baskets of one phone at the same moment would not see each other's order.
    await ctx.db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`open-orders ${phone}`}, 0))`)
    const open = await ctx.db.$count(orders, and(eq(orders.phone, phone), ne(orders.fulfilment, 'cancelled'), or(
      eq(orders.paymentState, 'pending'),
      and(eq(orders.paymentState, 'on-delivery'), inArray(orders.fulfilment, ['new', 'preparing'])),
    )))
    if (open >= limits.openPerPhone) {
      throw new OperationError('conflict', 'This phone number has too many unpaid orders.', { reason: 'too_many_open', most: limits.openPerPhone })
    }
  }
  if (source !== null && limits.unpaidPerAddress) {
    const recent = await ctx.db.$count(orders, and(
      eq(orders.source, source), gt(orders.placedAt, new Date(ctx.now.getTime() - 24 * 60 * MINUTE)), inArray(orders.paymentState, ['pending', 'void']),
      // Paying at the door is how these are meant, and the limit of the phone covers them.
      ne(orders.paymentFlow, 'on-delivery'),
    ))
    if (recent >= limits.unpaidPerAddress) throw new OperationError('conflict', 'Too many unpaid orders came from this internet address.', { reason: 'too_many_from_here' })
  }
}

const MINUTE = 60 * 1000

export const placeOrder = defineOperation({
  name: 'checkout.place',
  description: 'Turns a visitor\'s basket into an order and holds the goods. The same key gives the same order again, however often it is sent.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({
    basket: basketField,
    language: z.enum(LANGUAGE_CODES),
    key: z.uuid().describe('Made by the page once for each order, so that a double tap makes one order'),
    contact: contactField,
    delivery: z.string().max(40),
    payment: z.string().max(50),
    expectedTotal: z.int().min(0).describe('What the visitor saw as the total. Anything else is refused'),
    fingerprint: z.string().max(60).describe('`fingerprint` of the basket that the visitor saw. Another basket is refused, also when it costs the same'),
    source: z.string().max(100).nullable().describe('Keyed hash of the visitor\'s internet address, for a limit. Null when it says nothing'),
  }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language, key, contact: typed, delivery, payment, expectedTotal, fingerprint, source }) {
    // The same tap twice waits here for the first one, and then finds its order.
    const row = await findBasket(ctx, token, true)
    const refuse = (reason: string, message: string, details = {}) => new OperationError('conflict', message, { reason, ...details })
    if (!row) throw refuse('basket_empty', 'The basket is empty.')
    const [known] = await ctx.db.select().from(orders).where(and(eq(orders.basketId, row.id), eq(orders.checkoutKey, key)))
    const answer = (number: string, payOnline: boolean) => {
      const secret = orderKey(number)
      ctx.markSecret(secret)
      return { number, key: secret, payOnline }
    }
    if (known) return answer(known.number, known.paymentFlow === 'online' && known.paymentState === 'pending')

    await readerFor(ctx, language)
    const contact = checkContact(typed)
    const basket = await loadBasket(ctx, row, { lock: true, phone: contact.phone })
    const { lines, selling, subtotal, discount } = basket
    if (!selling.ordering.open) throw refuse('ordering_paused', 'The shop takes no orders at the moment.')
    if (!lines.length) throw refuse('basket_empty', 'The basket is empty.')
    if (lines.some(isChanged)) throw refuse('basket_changed', 'Prices or stock have changed. Look at the basket again.')
    if (subtotal < selling.limits.minimum) throw refuse('minimum', 'The order is below the minimum.', { minimum: selling.limits.minimum })
    if (discount?.problem) throw refuse(`discount_${discount.problem}`, `The discount code cannot be used: ${discount.problem}.`)

    const method = selling.delivery.find(item => item.id === delivery && item.active)
    if (!method || !serves(method.regions, contact.country, contact.province)) throw refuse('no_delivery', 'This way of delivery is not possible for this address.')
    const goods = subtotal - (discount?.amount ?? 0)
    const shipping = deliveryPrice(method, goods)
    const total = goods + shipping
    checkAmount(total)
    if (total !== expectedTotal || fingerprint !== fingerprintOf(basket)) throw refuse('basket_changed', 'The basket is not what the visitor saw. Look at the basket again.')
    const way = (await paymentMethods(ctx, total)).find(item => item.id === payment)
    if (!way) throw refuse('no_payment', 'This way of paying is not available for this order.')

    // Nothing to pay after a discount: the order is settled as it is placed.
    const free = total === 0
    const waits = !free && way.flow !== 'on-delivery'
    const { onlineMinutes, transferHours } = selling.hold
    if (!free) await checkOpenOrders(ctx, selling, contact.phone, source)
    const order = await insertOrder(ctx, {
      placedAt: ctx.now,
      language,
      currency: CURRENCY,
      paymentState: free ? 'paid' : waits ? 'pending' : 'on-delivery',
      stockState: waits ? 'held' : 'taken',
      holdUntil: waits ? new Date(ctx.now.getTime() + (way.flow === 'online' ? onlineMinutes : transferHours * 60) * MINUTE) : null,
      subtotal,
      discountId: discount?.id ?? null,
      discountCode: discount?.code ?? null,
      discount: discount?.amount ?? 0,
      deliveryId: method.id,
      deliveryName: method.name,
      deliveryPrice: shipping,
      deliveryCollect: isCollected(method, goods),
      total,
      paymentDriver: way.id,
      paymentFlow: way.flow,
      paymentName: way.name,
      name: contact.name,
      phone: contact.phone,
      address: { country: contact.country, province: contact.province, city: contact.city, address: contact.address, postalCode: contact.postalCode },
      note: contact.note,
      basketId: row.id,
      checkoutKey: key,
      source,
      test: way.test,
    })
    const covers = await coverImages(ctx, [...new Set(lines.map(line => line.productId))], 1)
    await ctx.db.insert(orderItems).values(lines.map((line, position) => ({
      orderId: order.id, position, variantId: line.variantId, productId: line.productId, title: line.title, options: line.options,
      sku: line.sku, imageId: line.imageId ?? covers.get(line.productId)?.[0] ?? null, unitPrice: line.price, quantity: line.quantity,
    })))
    if (waits) {
      await ctx.db.insert(stockReservations).values(lines.map(line => ({ orderId: order.id, variantId: line.variantId, quantity: line.quantity })))
      await enqueue(ctx.db, 'order.end-hold', String(order.id), { order: order.id }, order.holdUntil!)
    }
    else {
      await takeStock(ctx, order, lines)
    }
    // An online payment gets its row right before the provider is asked. The others have nobody to ask.
    if (!free && way.flow !== 'online') {
      await ctx.db.insert(payments).values({
        orderId: order.id, driver: way.id, flow: way.flow, amount: total, currency: CURRENCY, state: 'waiting', reference: order.number, createdAt: ctx.now,
      })
    }
    await ctx.db.delete(basketItems).where(eq(basketItems.basketId, row.id))
    await ctx.db.update(baskets).set({ discountCode: null }).where(eq(baskets.id, row.id))
    // One that is paid online is news once the money is there. Until then most are only somebody who looks around.
    if (free || way.flow !== 'online') await raiseAlert(ctx, ['order'], { order: order.id })
    await record(ctx, order.id, 'placed', { total })
    ctx.audit({ target: order.number, after: { total, payment: way.id, delivery: method.id, goods: lines.length, ...discount && { discount: discount.code } } })
    return answer(order.number, waits && way.flow === 'online')
  },
})

/** For a page whose answer got lost: the basket is empty by then, and the visitor would order again. */
export const findPlacedOrder = defineOperation({
  name: 'checkout.find',
  description: 'The order that a visitor\'s basket and checkout key have made, or null.',
  kind: 'read',
  input: z.strictObject({ basket: basketField, key: z.uuid() }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, key }) {
    const row = await findBasket(ctx, token)
    const [order] = row ? await ctx.db.select({ number: orders.number }).from(orders).where(and(eq(orders.basketId, row.id), eq(orders.checkoutKey, key))) : []
    return { order: order ? { number: order.number, key: orderKey(order.number) } : null }
  },
})

export const checkoutOperations = [getCheckout, placeOrder, findPlacedOrder] as const
