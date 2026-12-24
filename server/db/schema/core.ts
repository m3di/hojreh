import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, smallint, text, uuid } from 'drizzle-orm/pg-core'
import type { Role } from '../../../shared/permissions'
import { at } from './columns'

export const staff = pgTable('staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').$type<Role>().notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  disabledAt: at('disabled_at'),
})

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull().defaultNow(),
  lastSeenAt: at('last_seen_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
}, table => [index('sessions_staff_id_idx').on(table.staffId), index('sessions_expires_at_idx').on(table.expiresAt)])

export const installation = pgTable('installation', {
  id: smallint('id').primaryKey().default(1),
  setupCompletedAt: at('setup_completed_at'),
})

export const settings = pgTable('settings', {
  id: smallint('id').primaryKey().default(1),
  doc: jsonb('doc').notNull(),
  revision: integer('revision').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  at: at('at').notNull().defaultNow(),
  operation: text('operation').notNull(),
  target: text('target').notNull(),
  actorType: text('actor_type').$type<'staff' | 'mcp' | 'visitor' | 'system'>().notNull(),
  staffId: uuid('staff_id'),
  connectionId: text('connection_id'),
  actorLabel: text('actor_label').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
}, table => [index('audit_log_target_idx').on(table.target, table.id)])

export const secrets = pgTable('secrets', {
  name: text('name').primaryKey(),
  ciphertext: text('ciphertext').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export const driverSettings = pgTable('driver_settings', {
  kind: text('kind').notNull(),
  driver: text('driver').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.kind, table.driver] })])

/** Writes that were sent with a request id. See `server/operations/request-id.ts`. */
export const requests = pgTable('requests', {
  owner: text('owner').notNull(),
  id: text('id').notNull(),
  operation: text('operation').notNull(),
  input: text('input').notNull(),
  result: jsonb('result'),
  withheld: boolean('withheld').notNull().default(false),
  createdAt: at('created_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.owner, table.id] }), index('requests_created_at_idx').on(table.createdAt)])
