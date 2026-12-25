import { bigint, boolean, integer, jsonb, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import type { AlertKind, AlertProblem, AlertTarget } from '../../../shared/alerts'
import type { Language } from '../../../shared/languages'
import type { Attention } from '../../../shared/orders'
import { at } from './columns'

export const alertChannels = pgTable('alert_channels', {
  driver: text('driver').primaryKey(),
  accountId: text('account_id'),
  accountName: text('account_name'),
  busyUntil: at('busy_until'),
  pausedUntil: at('paused_until'),
  failures: integer('failures').notNull().default(0),
  problem: text('problem').$type<AlertProblem>(),
  problemSince: at('problem_since'),
  deliveredAt: at('delivered_at'),
  readAfter: bigint('read_after', { mode: 'number' }),
})

export const alertRecipients = pgTable('alert_recipients', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  driver: text('driver').notNull(),
  address: text('address').notNull(),
  target: text('target').$type<AlertTarget>().notNull(),
  name: text('name').notNull(),
  language: text('language').$type<Language>().notNull(),
  kinds: text('kinds').array().$type<AlertKind[]>().notNull(),
  details: boolean('details').notNull().default(false),
  connectedAt: at('connected_at').notNull().defaultNow(),
  unreachableAt: at('unreachable_at'),
  refusedSince: at('refused_since'),
  refusals: integer('refusals').notNull().default(0),
  pausedUntil: at('paused_until'),
}, table => [unique().on(table.driver, table.address)])

export const alertLinks = pgTable('alert_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  driver: text('driver').notNull(),
  codeHash: text('code_hash').notNull(),
  target: text('target').$type<AlertTarget>().notNull(),
  language: text('language').$type<Language>().notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
  usedAt: at('used_at'),
  recipientId: integer('recipient_id').references(() => alertRecipients.id, { onDelete: 'set null' }),
})

/** What an alert is about. References only. */
export interface AlertData {
  order?: number
  attention?: Attention[]
  variants?: number[]
}

export const alerts = pgTable('alerts', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  recipientId: integer('recipient_id').notNull().references(() => alertRecipients.id, { onDelete: 'cascade' }),
  event: text('event').notNull(),
  kind: text('kind').$type<AlertKind>().notNull(),
  data: jsonb('data').$type<AlertData>().notNull(),
  at: at('at').notNull(),
  state: text('state').$type<'waiting' | 'sending' | 'sent' | 'failed' | 'expired' | 'dropped'>().notNull().default('waiting'),
  maybeSent: boolean('maybe_sent').notNull().default(false),
  sentAt: at('sent_at'),
}, table => [unique().on(table.recipientId, table.event)])
