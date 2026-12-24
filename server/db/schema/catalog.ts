import { bigint, boolean, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Translated } from '../../../shared/translated'
import { at, tsvector } from './columns'
import { media } from './media'
import { pages } from './pages'

/** Texts that products and categories share. `slug` holds only the current addresses; see `slugs`. */
const texts = () => ({
  description: jsonb('description').$type<Translated>().notNull().default({}),
  slug: jsonb('slug').$type<Translated>().notNull().default({}),
  seoTitle: jsonb('seo_title').$type<Translated>().notNull().default({}),
  seoDescription: jsonb('seo_description').$type<Translated>().notNull().default({}),
})

export const categories = pgTable('categories', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  parentId: integer('parent_id').references((): AnyPgColumn => categories.id),
  position: integer('position').notNull(),
  visible: boolean('visible').notNull().default(true),
  name: jsonb('name').$type<Translated>().notNull(),
  ...texts(),
  imageId: integer('image_id').references(() => media.id),
  revision: integer('revision').notNull().default(1),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export type ProductStatus = 'draft' | 'active' | 'archived'

/** A choice such as colour. Keys are the same across products, so that lists can be filtered by them. */
export interface ProductOption {
  key: string
  name: Translated
  values: { key: string, label: Translated, swatch?: string }[]
}

export interface Specification {
  label: Translated
  value: Translated
}

export const products = pgTable('products', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  status: text('status').$type<ProductStatus>().notNull().default('draft'),
  title: jsonb('title').$type<Translated>().notNull(),
  shortText: jsonb('short_text').$type<Translated>().notNull().default({}),
  ...texts(),
  options: jsonb('options').$type<ProductOption[]>().notNull().default([]),
  specifications: jsonb('specifications').$type<Specification[]>().notNull().default([]),
  priceFrom: bigint('price_from', { mode: 'number' }),
  search: tsvector('search').notNull().default(''),
  revision: integer('revision').notNull().default(1),
  publishedAt: at('published_at'),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
})

export const variants = pgTable('variants', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  productId: integer('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  sku: text('sku'),
  options: jsonb('options').$type<Record<string, string>>().notNull().default({}),
  price: bigint('price', { mode: 'number' }).notNull(),
  compareAtPrice: bigint('compare_at_price', { mode: 'number' }),
  stock: integer('stock').notNull().default(0),
  active: boolean('active').notNull().default(true),
  imageId: integer('image_id').references(() => media.id),
})

export const stockMovements = pgTable('stock_movements', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  variantId: integer('variant_id').notNull().references(() => variants.id, { onDelete: 'cascade' }),
  at: at('at').notNull().defaultNow(),
  change: integer('change').notNull(),
  stockAfter: integer('stock_after').notNull(),
  reason: text('reason').notNull(),
  note: text('note'),
  actorLabel: text('actor_label').notNull(),
})

export const productCategories = pgTable('product_categories', {
  productId: integer('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  categoryId: integer('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
}, table => [primaryKey({ columns: [table.productId, table.categoryId] })])

export const productMedia = pgTable('product_media', {
  productId: integer('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  mediaId: integer('media_id').notNull().references(() => media.id),
  position: integer('position').notNull(),
}, table => [primaryKey({ columns: [table.productId, table.mediaId] })])

export const slugs = pgTable('slugs', {
  kind: text('kind').$type<'category' | 'product' | 'page'>().notNull(),
  slug: text('slug').notNull(),
  categoryId: integer('category_id').references(() => categories.id, { onDelete: 'cascade' }),
  productId: integer('product_id').references(() => products.id, { onDelete: 'cascade' }),
  pageId: integer('page_id').references(() => pages.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.kind, table.slug] })])
