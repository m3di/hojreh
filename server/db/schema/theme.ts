import { integer, jsonb, pgTable, smallint, text, uuid } from 'drizzle-orm/pg-core'
import { at } from './columns'
import { staff } from './core'

export const themeDraft = pgTable('theme_draft', {
  id: smallint('id').primaryKey().default(1),
  doc: jsonb('doc').notNull(),
  revision: integer('revision').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export const themeVersions = pgTable('theme_versions', {
  version: integer('version').primaryKey(),
  doc: jsonb('doc').notNull(),
  note: text('note'),
  publishedAt: at('published_at').notNull().defaultNow(),
  publishedBy: uuid('published_by').references(() => staff.id, { onDelete: 'set null' }),
})
