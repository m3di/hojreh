import { and, asc, count, desc, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { parseReference, referenceField, toReference } from '../../../shared/references'
import { mergeTranslated, translatedText } from '../../../shared/translated'
import { categories, productCategories, productMedia, products, variants } from '../../db/schema'
import type { ProductOption, ProductStatus } from '../../db/schema'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { loadMedia, mediaView, requireMedia } from '../media/view'
import { checkRevision } from './categories'
import { CURRENCY, revisionField, textFields, titleField } from './inputs'
import { offerFacts, needsApprovalForOffer } from './price-drop'
import { refreshProduct, searchQuery } from './search'
import { oldSlugs, saveSlugs } from './slugs'
import { heldStock, LOW_STOCK, requireNotHeld, sellableStock } from './stock'
import { loadTree, notFound, withDescendants } from './tree'
import {
  cleanOptions, listedVariant, lockProduct, stockFacts, MAX_VARIANTS, newVariant, optionsField, productNotFound, saveVariants, variantsOf, variantView,
} from './variants'
import type { ProductRow } from './variants'

const STATUSES = ['draft', 'active', 'archived'] as const

const references = (prefix: 'C' | 'M', max: number, description: string) =>
  z.array(referenceField(prefix)).max(max).refine(list => new Set(list).size === list.length, 'One is listed twice').describe(description)

const specificationText = (max: number) => translatedText(max).refine(value => Object.values(value).some(Boolean), 'Needs a text in at least one language')

const fields = {
  ...textFields,
  shortText: titleField('One or two sentences for lists and the top of the page').optional(),
  status: z.enum(STATUSES).optional().describe('draft: only staff see it. active: on the shop. archived: taken off the shop but kept'),
  categories: references('C', 20, 'All categories it belongs to, the main one first. Replaces the whole list').optional(),
  media: references('M', 40, 'Images and videos in display order. The first image stands for the product. Replaces the whole list').optional(),
  specifications: z.array(z.strictObject({ label: specificationText(80), value: specificationText(500) })).max(60).optional()
    .describe('Facts such as {"label": {"en": "Material"}, "value": {"en": "Oak"}}, in order. Replaces the whole list'),
}

/** The product with everything staff can change, as `catalog.get-product` returns it. */
async function productView(ctx: ReviewContext, row: ProductRow) {
  const own = await variantsOf(ctx, row.id)
  const links = await ctx.db.select({ id: productCategories.categoryId }).from(productCategories)
    .where(eq(productCategories.productId, row.id)).orderBy(asc(productCategories.position))
  const items = await ctx.db.select({ id: productMedia.mediaId }).from(productMedia)
    .where(eq(productMedia.productId, row.id)).orderBy(asc(productMedia.position))
  return {
    ref: toReference('P', row.id),
    status: row.status,
    title: row.title,
    shortText: row.shortText,
    description: row.description,
    slug: row.slug,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    categories: links.map(link => toReference('C', link.id)),
    media: items.map(item => toReference('M', item.id)),
    specifications: row.specifications,
    options: row.options,
    currency: CURRENCY,
    variants: own.map(variantView),
    revision: row.revision,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function setCategories(ctx: OperationContext, productId: number, ids: number[]) {
  await ctx.db.delete(productCategories).where(eq(productCategories.productId, productId))
  if (!ids.length) return
  const found = await ctx.db.select({ id: categories.id }).from(categories).where(inArray(categories.id, ids))
    .orderBy(categories.id).for('key share')
  const missing = ids.filter(id => !found.some(row => row.id === id))
  if (missing.length) throw notFound(missing)
  await ctx.db.insert(productCategories).values(ids.map((categoryId, position) => ({ productId, categoryId, position })))
}

async function setMedia(ctx: OperationContext, productId: number, ids: number[]) {
  await ctx.db.delete(productMedia).where(eq(productMedia.productId, productId))
  if (!ids.length) return
  await requireMedia(ctx, ids)
  await ctx.db.insert(productMedia).values(ids.map((mediaId, position) => ({ productId, mediaId, position })))
}

function requireTitle(title: ProductRow['title']) {
  if (!Object.keys(title).length) throw new OperationError('invalid_input', 'A product needs a title in at least one language.')
}

export const getProduct = defineOperation({
  name: 'catalog.get-product',
  description: 'One product with all texts, options, variants with exact stock, categories and media. Of the stock, `held` is kept for '
    + 'unfinished orders and only the rest can be sold. Prices are in rials.',
  kind: 'read',
  input: z.strictObject({ product: referenceField('P') }),
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, { product: id }) {
    const [row] = await ctx.db.select().from(products).where(eq(products.id, id))
    if (!row) throw productNotFound(id)
    const view = await productView(ctx, row)
    const ids = view.media.map(ref => parseReference('M', ref)!)
    const items = await loadMedia(ctx, ids)
    const held = await heldStock(ctx, view.variants.map(({ ref }) => parseReference('V', ref)!))
    const own = view.variants.map(variant => ({ ...variant, held: held.get(parseReference('V', variant.ref)!) ?? 0 }))
    return { ...view, variants: own, media: ids.map(item => mediaView(items.get(item)!, items)), oldSlugs: await oldSlugs(ctx, 'product', id, row.slug) }
  },
})

const newProduct = z.strictObject({
  title: titleField('Title of the product'),
  ...fields,
  options: optionsField.default([]),
  variants: z.array(newVariant).min(1).max(MAX_VARIANTS)
    .describe('Without options: exactly one, such as [{"price": 1500000, "stock": 4}]. With options: each with its values'),
})

export const createProduct = defineOperation({
  name: 'catalog.create-product',
  description: 'Adds a product. It is a draft that only staff see, unless status is active. For a product without choices send '
    + 'one variant with its price; otherwise send options and a variant for every combination that exists.',
  kind: 'write',
  input: newProduct,
  permission: 'catalog.write',
  risk: 'direct',
  run: insertProduct,
})

export async function insertProduct(ctx: OperationContext, input: z.output<typeof newProduct>) {
  const title = mergeTranslated({}, input.title)
  requireTitle(title)
  const options = cleanOptions(input.options)
  const status = input.status ?? 'draft'
  const [{ id } = { id: 0 }] = await ctx.db.insert(products).values({
    title,
    status,
    publishedAt: status === 'active' ? ctx.now : null,
    shortText: mergeTranslated({}, input.shortText),
    description: mergeTranslated({}, input.description),
    seoTitle: mergeTranslated({}, input.seoTitle),
    seoDescription: mergeTranslated({}, input.seoDescription),
    specifications: cleanSpecifications(input.specifications ?? []),
    options,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  }).returning({ id: products.id })
  const slug = await saveSlugs(ctx, { kind: 'product', id, current: {}, patch: input.slug, title })
  await ctx.db.update(products).set({ slug }).where(eq(products.id, id))
  await saveVariants(ctx, id, options, input.variants)
  await setCategories(ctx, id, input.categories ?? [])
  await setMedia(ctx, id, input.media ?? [])
  await refreshProduct(ctx, id)
  const [row] = await ctx.db.select().from(products).where(eq(products.id, id))
  const view = await productView(ctx, row!)
  ctx.audit({ target: view.ref, after: view })
  return view
}

const cleanSpecifications = (list: ProductRow['specifications']) =>
  list.map(({ label, value }) => ({ label: mergeTranslated(label), value: mergeTranslated(value) }))

export const updateProduct = defineOperation({
  name: 'catalog.update-product',
  description: 'Changes the texts, status, categories, media or specifications of a product. Send only what changes. '
    + 'Prices and options have their own operations, and so does stock.',
  kind: 'write',
  input: z.strictObject({
    product: referenceField('P'),
    expectedRevision: revisionField,
    title: titleField('Title of the product').optional(),
    ...fields,
  }),
  permission: 'catalog.write',
  risk: 'direct',
  // Publishing again shows the prices that were changed meanwhile.
  needsApproval: needsApprovalForOffer,
  volatile: ['variants.*.stock', 'updatedAt'],
  facts: offerFacts,
  run: (ctx, { product, expectedRevision, ...patch }) => changeProduct(ctx, product, expectedRevision, patch),
})

type ProductPatch = Partial<Omit<z.output<typeof newProduct>, 'options' | 'variants'>>

async function changeProduct(
  ctx: OperationContext,
  id: number,
  expectedRevision: number | undefined,
  patch: ProductPatch,
  changeVariants?: () => Promise<ProductOption[]>,
) {
  const row = await lockProduct(ctx, id)
  const ref = toReference('P', id)
  checkRevision(ref, expectedRevision, row.revision)
  const before = await productView(ctx, row)
  const title = mergeTranslated(row.title, patch.title)
  requireTitle(title)
  const status: ProductStatus = patch.status ?? row.status
  const [after] = await ctx.db.update(products).set({
    title,
    status,
    publishedAt: row.publishedAt ?? (status === 'active' ? ctx.now : null),
    shortText: mergeTranslated(row.shortText, patch.shortText),
    description: mergeTranslated(row.description, patch.description),
    seoTitle: mergeTranslated(row.seoTitle, patch.seoTitle),
    seoDescription: mergeTranslated(row.seoDescription, patch.seoDescription),
    // Nobody can have followed an address of a product that was never public.
    slug: await saveSlugs(ctx, { kind: 'product', id, current: row.slug, patch: patch.slug, title, forgetOld: !row.publishedAt }),
    specifications: patch.specifications ? cleanSpecifications(patch.specifications) : undefined,
    options: await changeVariants?.(),
    revision: row.revision + 1,
    updatedAt: ctx.now,
  }).where(eq(products.id, id)).returning()
  if (patch.categories) await setCategories(ctx, id, patch.categories)
  if (patch.media) await setMedia(ctx, id, patch.media)
  await refreshProduct(ctx, id)
  const view = await productView(ctx, after!)
  ctx.audit({ target: ref, before, after: view })
  return view
}

/** The panel's form holds everything about a product, so it is saved as one change: all of it or nothing. */
export const saveProduct = defineOperation({
  name: 'catalog.save-product',
  description: 'Saves the whole form of a product at once: texts, categories, media, options and variants, also deleting variants.',
  kind: 'write',
  input: z.strictObject({
    product: referenceField('P'),
    expectedRevision: revisionField,
    title: titleField('Title of the product').optional(),
    ...fields,
    choices: z.strictObject({
      options: optionsField,
      variants: z.array(listedVariant).min(1).max(MAX_VARIANTS),
      remove: z.array(referenceField('V')).max(MAX_VARIANTS).default([]).describe('Variants to delete with their stock history'),
    }).optional(),
  }),
  permission: 'catalog.write',
  // It can delete variants, which an agent may only do with approval. Agents have the smaller operations.
  risk: 'never',
  run: (ctx, { product, expectedRevision, choices, ...patch }) => changeProduct(ctx, product, expectedRevision, patch, choices && (async () => {
    const options = cleanOptions(choices.options)
    if (choices.remove.length) {
      // In the order of their ids, like every other lock on variants.
      await ctx.db.select({ id: variants.id }).from(variants).where(eq(variants.productId, product)).orderBy(variants.id).for('update')
      await ctx.db.delete(variants).where(and(eq(variants.productId, product), inArray(variants.id, choices.remove)))
    }
    await saveVariants(ctx, product, options, choices.variants)
    return options
  })),
})

export const deleteProduct = defineOperation({
  name: 'catalog.delete-product',
  description: 'Deletes a product for good, with its variants, stock history, address and redirects. Its media stay. '
    + 'To take it off the shop, set status to archived with catalog.update-product instead.',
  kind: 'write',
  input: z.strictObject({ product: referenceField('P') }),
  permission: 'catalog.write',
  risk: 'approval',
  async review(ctx, { product }) {
    const before = await productView(ctx, await lockProduct(ctx, product))
    await requireNotHeld(ctx, (await variantsOf(ctx, product)).map(row => row.id))
    return [{ target: before.ref, before }]
  },
  volatile: ['variants.*.stock'],
  facts: (ctx, { product }) => stockFacts(ctx, product),
  async run(ctx, { product: id }) {
    const row = await lockProduct(ctx, id)
    const before = await productView(ctx, row)
    // The cascade would lock them in any order, and a stock change locks them by id.
    await requireNotHeld(ctx, (await variantsOf(ctx, id)).map(row => row.id))
    await ctx.db.delete(products).where(eq(products.id, id))
    ctx.audit({ target: before.ref, before })
    return { deleted: before.ref }
  },
})

const listInput = z.strictObject({
  query: z.string().trim().max(200).optional().describe('Words from the title or details, an SKU, or a reference such as P-12'),
  status: z.enum(STATUSES).optional(),
  category: referenceField('C', 'Only products in this category or below it').optional(),
  stock: z.enum(['out', 'low']).optional()
    .describe(`Only products with a variant on sale that has none left (out), or between 1 and ${LOW_STOCK} (low)`),
  missingLanguage: z.enum(LANGUAGE_CODES).optional().describe('Only products without a title or description in this language'),
  missingText: z.enum(['title', 'description']).optional().describe('With missingLanguage: only products without this one'),
  before: referenceField('P', 'To get the next page: the `next` of the last one').optional(),
  limit: z.int().min(1).max(100).default(30),
})

/** One page of the products that staff see, and how many there are in all. */
async function findProducts(ctx: OperationContext, input: z.output<typeof listInput>) {
  const { query, status, category, stock, missingLanguage, missingText, before, limit } = input
  const conditions = [status && eq(products.status, status)]
  if (query) {
    const byRef = parseReference('P', query)
    const words = searchQuery(query, 'staff')
    conditions.push(or(byRef === null ? undefined : eq(products.id, byRef), words ? sql`${products.search} @@ ${words}` : undefined) ?? sql`false`)
  }
  if (category) {
    const ids = withDescendants((await loadTree(ctx)).require(category)).map(node => node.row.id)
    conditions.push(inArray(products.id, ctx.db.select({ id: productCategories.productId }).from(productCategories).where(inArray(productCategories.categoryId, ids))))
  }
  if (stock) {
    conditions.push(inArray(products.id, ctx.db.select({ id: variants.productId }).from(variants).where(and(
      variants.active, stock === 'out' ? sql`${sellableStock} <= 0` : sql`${sellableStock} between 1 and ${LOW_STOCK}`,
    ))))
  }
  if (missingLanguage) {
    const texts = (['title', 'description'] as const).filter(name => !missingText || name === missingText)
    conditions.push(or(...texts.map(name => sql`not ${products[name]} ? ${missingLanguage}`)))
  }

  const [total] = await ctx.db.select({ count: count() }).from(products).where(and(...conditions))
  const rows = await ctx.db.select().from(products)
    .where(and(...conditions, before ? lt(products.id, before) : undefined))
    .orderBy(desc(products.id)).limit(limit + 1)
  const page = rows.slice(0, limit)
  return { total: total!.count, page, next: rows.length > limit ? toReference('P', page.at(-1)!.id) : null }
}

export const listProducts = defineOperation({
  name: 'catalog.list-products',
  description: 'Products for staff, newest first, also drafts and archived ones, with price range and total stock, of which `held` is kept for unfinished orders. Prices are in rials.',
  kind: 'read',
  input: listInput,
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, input) {
    const { total, page, next } = await findProducts(ctx, input)
    const ids = page.map(row => row.id)
    const totals = !ids.length
      ? []
      : await ctx.db.select({
          id: variants.productId,
          variants: count(),
          stock: sql<number>`sum(${variants.stock})::int`,
          held: sql<number>`sum(${variants.stock} - ${sellableStock})::int`,
          from: sql<string>`min(${variants.price})`.mapWith(Number),
          to: sql<string>`max(${variants.price})`.mapWith(Number),
        }).from(variants).where(inArray(variants.productId, ids)).groupBy(variants.productId)
    const covers = await coverImages(ctx, ids, 1)
    const media = await loadMedia(ctx, [...covers.values()].flat())
    return {
      total,
      currency: CURRENCY,
      products: page.map((row) => {
        const { variants, stock, held, from, to } = totals.find(item => item.id === row.id)!
        const cover = media.get(covers.get(row.id)?.[0] ?? 0)
        return {
          ref: toReference('P', row.id),
          title: row.title,
          slug: row.slug,
          status: row.status,
          price: { from, to },
          stock,
          held,
          variants,
          image: cover ? mediaView(cover) : null,
          updatedAt: row.updatedAt,
        }
      }),
      next,
    }
  },
})

/** For checking and counting stock, which is about variants: a product is only where they belong. */
export const listStock = defineOperation({
  name: 'catalog.list-stock',
  description: 'Products with the exact stock of each variant, newest first. Of the stock, `held` is kept for unfinished orders: it is still on the shelf, '
    + 'and only the rest can be sold. Takes the same filters as catalog.list-products; '
    + 'with a stock filter, each product still comes with all of its variants.',
  kind: 'read',
  input: listInput,
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, input) {
    const { total, page, next } = await findProducts(ctx, input)
    const ids = page.map(row => row.id)
    const own = ids.length
      ? await ctx.db.select().from(variants).where(inArray(variants.productId, ids)).orderBy(variants.position, variants.id)
      : []
    const held = await heldStock(ctx, own.map(variant => variant.id))
    const covers = await coverImages(ctx, ids, 1)
    const media = await loadMedia(ctx, [...covers.values()].flat())
    return {
      total,
      lowAt: LOW_STOCK,
      products: page.map((row) => {
        const cover = media.get(covers.get(row.id)?.[0] ?? 0)
        return {
          ref: toReference('P', row.id),
          title: row.title,
          status: row.status,
          options: row.options,
          image: cover ? mediaView(cover) : null,
          variants: own.filter(item => item.productId === row.id).map(item => ({ ...variantView(item), held: held.get(item.id) ?? 0 })),
        }
      }),
      next,
    }
  },
})

/** The keys already in use, so that the same color or size gets the same key in the next product. */
export const listOptions = defineOperation({
  name: 'catalog.list-options',
  description: 'Every option and value that products of this shop use, with their keys and names. Use these keys again in new products: customers filter by them.',
  kind: 'read',
  input: z.strictObject({}),
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx) {
    const rows = await ctx.db.select({ options: products.options }).from(products)
      .where(sql`${products.options} <> '[]'::jsonb`).orderBy(products.id)
    const found = new Map<string, { name: ProductOption['name'], values: Map<string, ProductOption['values'][number]> }>()
    for (const { key, name, values } of rows.flatMap(row => row.options)) {
      // Products can disagree on a name or color. The oldest decides, as in the filters visitors see.
      const option = found.get(key) ?? { name, values: new Map() }
      found.set(key, option)
      for (const value of values) if (!option.values.has(value.key)) option.values.set(value.key, value)
    }
    return { options: [...found].map(([key, { name, values }]) => ({ key, name, values: [...values.values()] })) }
  },
})

/** The first images of each product, in display order. Videos are skipped: lists show still pictures. */
export async function coverImages(ctx: OperationContext, productIds: number[], perProduct: number): Promise<Map<number, number[]>> {
  if (!productIds.length) return new Map()
  const { rows } = await ctx.db.execute<{ product_id: number, ids: number[] }>(sql`
    select pm.product_id, (array_agg(pm.media_id order by pm.position))[1:${sql.raw(String(perProduct))}] as ids
    from product_media pm join media m on m.id = pm.media_id and m.kind = 'image'
    where ${inArray(sql`pm.product_id`, productIds)} group by pm.product_id`)
  return new Map(rows.map(row => [row.product_id, row.ids]))
}

export const productOperations = [
  listProducts, listStock, listOptions, getProduct, createProduct, updateProduct, saveProduct, deleteProduct,
] as const
