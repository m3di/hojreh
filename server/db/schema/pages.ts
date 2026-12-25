import { integer, jsonb, pgTable } from 'drizzle-orm/pg-core'
import { at } from './columns'

/** Pages that the shop writes itself. The documents are read with `pageDocument`. */
export const pages = pgTable('pages', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  draft: jsonb('draft').notNull(),
  published: jsonb('published'),
  revision: integer('revision').notNull().default(1),
  /** The revision that `published` was made from. The draft has changes when `revision` is higher. */
  publishedRevision: integer('published_revision'),
  publishedAt: at('published_at'),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})
