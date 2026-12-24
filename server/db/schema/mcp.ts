import { index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import type { Permission } from '../../../shared/permissions'
import { at } from './columns'
import { staff } from './core'

export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  /** Keyed hash of the network that registered it. */
  source: text('source'),
  createdAt: at('created_at').notNull().defaultNow(),
})

export const mcpConnections = pgTable('mcp_connections', {
  id: text('id').primaryKey(),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'oauth' | 'token'>().notNull(),
  clientId: text('client_id'),
  name: text('name').notNull(),
  scopes: jsonb('scopes').$type<Permission[]>().notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  lastUsedAt: at('last_used_at'),
  expiresAt: at('expires_at').notNull(),
  revokedAt: at('revoked_at'),
}, table => [index('mcp_connections_staff_id_idx').on(table.staffId), index('mcp_connections_client_id_idx').on(table.clientId)])

export const oauthCodes = pgTable('oauth_codes', {
  codeHash: text('code_hash').primaryKey(),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  resource: text('resource').notNull(),
  scopes: jsonb('scopes').$type<Permission[]>().notNull(),
  expiresAt: at('expires_at').notNull(),
  usedAt: at('used_at'),
  connectionId: text('connection_id').references(() => mcpConnections.id, { onDelete: 'cascade' }),
}, table => [index('oauth_codes_expires_at_idx').on(table.expiresAt)])

export const mcpTokens = pgTable('mcp_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  connectionId: text('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'access' | 'refresh' | 'personal'>().notNull(),
  resource: text('resource').notNull(),
  expiresAt: at('expires_at').notNull(),
  generation: integer('generation').notNull().default(0),
  usedAt: at('used_at'),
}, table => [index('mcp_tokens_connection_id_idx').on(table.connectionId), index('mcp_tokens_expires_at_idx').on(table.expiresAt)])

/** One thing an operation would change, with secrets and personal data already removed. */
export interface RecordedChange {
  target: string
  before: unknown
  after: unknown
}

export const approvals = pgTable('approvals', {
  id: text('id').primaryKey(),
  operation: text('operation').notNull(),
  request: text('request').notNull(),
  changes: jsonb('changes').$type<RecordedChange[]>().notNull(),
  status: text('status').$type<'pending' | 'approved' | 'rejected' | 'stale' | 'failed'>().notNull().default('pending'),
  connectionId: text('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  requestedBy: text('requested_by').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
  decidedAt: at('decided_at'),
  decidedBy: text('decided_by'),
  error: jsonb('error').$type<{ code: string, message: string }>(),
}, table => [index('approvals_created_at_idx').on(table.createdAt), index('approvals_connection_id_idx').on(table.connectionId)])

/** Where an agent sends one file from its own computer. */
export const mediaUploads = pgTable('media_uploads', {
  tokenHash: text('token_hash').primaryKey(),
  connectionId: text('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'image' | 'video'>().notNull(),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
  mediaRef: text('media_ref'),
}, table => [index('media_uploads_connection_id_idx').on(table.connectionId), index('media_uploads_expires_at_idx').on(table.expiresAt)])

export const themePreviews = pgTable('theme_previews', {
  tokenHash: text('token_hash').primaryKey(),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'cascade' }),
  connectionId: text('connection_id').references(() => mcpConnections.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull().defaultNow(),
  expiresAt: at('expires_at').notNull(),
}, table => [index('theme_previews_expires_at_idx').on(table.expiresAt)])
