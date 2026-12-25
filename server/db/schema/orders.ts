import { bigint, boolean, integer, jsonb, pgTable, primaryKey, smallint, text, unique, uuid } from 'drizzle-orm/pg-core'
import type { Contact } from '../../../shared/contact'
import type { Language } from '../../../shared/languages'
import type { Attention, FulfilmentState, PaymentFlow, PaymentState } from '../../../shared/orders'
import type { Translated } from '../../../shared/translated'
import { variants } from './catalog'
import { at } from './columns'

const amount = (name: string) => bigint(name, { mode: 'number' })

export const selling = pgTable('selling', {
  id: smallint('id').primaryKey().default(1),
  doc: jsonb('doc').notNull(),
  revision: integer('revision').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export const baskets = pgTable('baskets', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: text('token_hash').notNull(),
  discountCode: text('discount_code'),
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
})

export const basketItems = pgTable('basket_items', {
  basketId: uuid('basket_id').notNull().references(() => baskets.id, { onDelete: 'cascade' }),
  variantId: integer('variant_id').notNull(),
  quantity: integer('quantity').notNull(),
  seenPrice: amount('seen_price').notNull(),
  title: jsonb('title').$type<Translated>().notNull(),
  addedAt: at('added_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.basketId, table.variantId] })])

export const discounts = pgTable('discounts', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  code: text('code').notNull(),
  kind: text('kind').$type<'percent' | 'amount'>().notNull(),
  value: amount('value').notNull(),
  minimum: amount('minimum').notNull().default(0),
  startsAt: at('starts_at'),
  endsAt: at('ends_at'),
  totalLimit: integer('total_limit'),
  phoneLimit: integer('phone_limit'),
  active: boolean('active').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  createdAt: at('created_at').notNull().defaultNow(),
})

export type OrderAddress = Pick<Contact, 'country' | 'province' | 'city' | 'address' | 'postalCode'>

export const orders = pgTable('orders', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  number: text('number').notNull(),
  placedAt: at('placed_at').notNull().defaultNow(),
  language: text('language').$type<Language>().notNull(),
  currency: text('currency').$type<'IRR'>().notNull(),
  paymentState: text('payment_state').$type<PaymentState>().notNull(),
  fulfilment: text('fulfilment').$type<FulfilmentState>().notNull().default('new'),
  stockState: text('stock_state').$type<'held' | 'taken' | 'none'>().notNull(),
  holdUntil: at('hold_until'),
  cancelReason: text('cancel_reason'),
  attention: text('attention').array().$type<Attention[]>().notNull().default([]),
  test: boolean('test').notNull().default(false),
  subtotal: amount('subtotal').notNull(),
  discountId: integer('discount_id').references(() => discounts.id, { onDelete: 'set null' }),
  discountCode: text('discount_code'),
  discount: amount('discount').notNull().default(0),
  deliveryId: text('delivery_id').notNull(),
  deliveryName: jsonb('delivery_name').$type<Translated>().notNull(),
  deliveryPrice: amount('delivery_price').notNull(),
  /** The carrier collects its price at the door, so it is not in the total. */
  deliveryCollect: boolean('delivery_collect').notNull().default(false),
  total: amount('total').notNull(),
  paymentDriver: text('payment_driver').notNull(),
  paymentFlow: text('payment_flow').$type<PaymentFlow>().notNull(),
  paymentName: jsonb('payment_name').$type<Translated>().notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  address: jsonb('address').$type<OrderAddress>().notNull(),
  note: text('note').notNull().default(''),
  transferReference: text('transfer_reference'),
  carrier: text('carrier'),
  trackingCode: text('tracking_code'),
  trackingUrl: text('tracking_url'),
  basketId: uuid('basket_id').notNull(),
  checkoutKey: uuid('checkout_key').notNull(),
  source: text('source'),
}, table => [unique().on(table.basketId, table.checkoutKey)])

export const orderItems = pgTable('order_items', {
  orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  variantId: integer('variant_id').notNull(),
  productId: integer('product_id').notNull(),
  title: jsonb('title').$type<Translated>().notNull(),
  options: jsonb('options').$type<{ name: Translated, label: Translated }[]>().notNull(),
  sku: text('sku'),
  imageId: integer('image_id'),
  unitPrice: amount('unit_price').notNull(),
  quantity: integer('quantity').notNull(),
}, table => [primaryKey({ columns: [table.orderId, table.position] })])

export const stockReservations = pgTable('stock_reservations', {
  orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  variantId: integer('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull(),
}, table => [primaryKey({ columns: [table.orderId, table.variantId] })])

export const orderEvents = pgTable('order_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  at: at('at').notNull().defaultNow(),
  type: text('type').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  note: text('note'),
  actorLabel: text('actor_label').notNull(),
})
