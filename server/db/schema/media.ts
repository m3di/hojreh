import { integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Translated } from '../../../shared/translated'
import { at } from './columns'

export interface MediaFile {
  /** Key in the storage driver. */
  key: string
  contentType: string
  bytes: number
  width?: number
  height?: number
}

export const media = pgTable('media', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  kind: text('kind').$type<'image' | 'video'>().notNull(),
  alt: jsonb('alt').$type<Translated>().notNull().default({}),
  name: text('name'),
  width: integer('width'),
  height: integer('height'),
  durationMs: integer('duration_ms'),
  placeholder: text('placeholder'),
  files: jsonb('files').$type<MediaFile[]>().notNull(),
  posterId: integer('poster_id').references((): AnyPgColumn => media.id),
  createdAt: at('created_at').notNull().defaultNow(),
})
