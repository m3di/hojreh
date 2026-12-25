import { bigint, integer, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import type { PaymentFlow } from '../../../shared/orders'
import { at } from './columns'
import { orders } from './orders'

export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: integer('order_id').notNull().references(() => orders.id),
  driver: text('driver').notNull(),
  flow: text('flow').$type<PaymentFlow>().notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  currency: text('currency').$type<'IRR'>().notNull(),
  state: text('state').$type<'starting' | 'waiting' | 'paid' | 'failed'>().notNull(),
  returnTokenHash: text('return_token_hash'),
  reference: text('reference'),
  redirectUrl: text('redirect_url'),
  transactionId: text('transaction_id'),
  failure: text('failure'),
  createdAt: at('created_at').notNull().defaultNow(),
  checkedAt: at('checked_at'),
  paidAt: at('paid_at'),
  captureAt: at('capture_at'),
  /** When the provider first said that the customer paid while the shop did not have the money. */
  unneededAt: at('unneeded_at'),
  closedAt: at('closed_at'),
}, table => [unique().on(table.driver, table.reference)])

export const refunds = pgTable('refunds', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  orderId: integer('order_id').notNull().references(() => orders.id),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  reference: text('reference'),
  at: at('at').notNull().defaultNow(),
  actorLabel: text('actor_label').notNull(),
})

export const unknownPayments = pgTable('unknown_payments', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  driver: text('driver').notNull(),
  reference: text('reference').notNull(),
  amount: bigint('amount', { mode: 'number' }),
  site: text('site'),
  firstSeenAt: at('first_seen_at').notNull().defaultNow(),
  lastSeenAt: at('last_seen_at').notNull().defaultNow(),
  closedAt: at('closed_at'),
}, table => [unique().on(table.driver, table.reference)])
