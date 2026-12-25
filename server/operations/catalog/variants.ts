import { asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { normalizeDigits } from '../../../shared/digits'
import { referenceField, toReference } from '../../../shared/references'
import { mergeTranslated, translatedText } from '../../../shared/translated'
import { products, variants } from '../../db/schema'
import type { ProductOption } from '../../db/schema'
import type { OperationContext, ReviewContext, ReviewFacts } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { requireMedia } from '../media/view'
import { checkRevision } from './categories'
import { optionKey, priceField, revisionField } from './inputs'
import { offerFacts, needsApprovalForOffer } from './price-drop'
import { refreshProduct } from './search'
import { MAX_STOCK, moveStock, requireNotHeld } from './stock'

export type ProductRow = typeof products.$inferSelect
export type VariantRow = typeof variants.$inferSelect

export const MAX_VARIANTS = 100

export const skuField = z.string().trim().min(1).max(60).transform(normalizeDigits)
  .describe('Your own stock code. Unique in the shop, in any letter case')

const compareAtField = priceField.nullable()
  .describe('Price before the reduction, shown crossed out. Must be higher than the price; null when there is no reduction')

const imageField = referenceField('M', 'Image shown when this variant is chosen; null for none').nullable()

const labelField = (what: string) => translatedText(80).refine(value => Object.values(value).some(Boolean), 'Needs a text in at least one language')
  .describe(`${what}, per language`)

const eachOnce = <Key extends string>(key: Key) => (items: Record<Key, unknown>[]) =>
  new Set(items.map(item => item[key])).size === items.length

export const optionsField = z.array(z.strictObject({
  key: optionKey.describe('Such as "color". Use the same key in every product: customers filter by it'),
  name: labelField('Name of the option'),
  values: z.array(z.strictObject({
    key: optionKey.describe('Such as "dark-red". Use the same key in every product'),
    label: labelField('Name of the value'),
    swatch: z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Use a color such as #aa2233').optional()
      .describe('For colors: the color to show, such as #aa2233'),
  })).min(1).max(50).refine(eachOnce('key'), 'Two values have the same key'),
})).max(3).refine(eachOnce('key'), 'Two options have the same key')
  .describe('Choices a customer makes, such as color and size, in display order. Empty for a product without choices')

const choice = z.record(optionKey, optionKey).describe('The value of every option, such as {"color": "red", "size": "m"}')

export const newVariant = z.strictObject({
  options: choice.default({}),
  price: priceField,
  compareAtPrice: compareAtField.default(null),
  sku: skuField.nullable().default(null),
  stock: z.int().min(0).max(MAX_STOCK).optional().describe('Stock to start with. Only for a new variant'),
  active: z.boolean().default(true).describe('Whether it is offered for sale'),
  image: imageField.default(null),
})

export const listedVariant = newVariant.extend({
  variant: referenceField('V', 'Reference of an existing variant. Leave out to add a new one').optional(),
})

type ListedVariant = z.output<typeof listedVariant>

export function variantView(row: VariantRow) {
  return {
    ref: toReference('V', row.id),
    sku: row.sku,
    options: row.options,
    price: row.price,
    compareAtPrice: row.compareAtPrice,
    stock: row.stock,
    active: row.active,
    image: row.imageId === null ? null : toReference('M', row.imageId),
  }
}

export const variantsOf = (ctx: ReviewContext, productId: number) =>
  ctx.db.select().from(variants).where(eq(variants.productId, productId)).orderBy(asc(variants.position), asc(variants.id))

/** Reads a product and keeps others from changing it or its variants until this change is saved. */
export async function lockProduct(ctx: ReviewContext, id: number): Promise<ProductRow> {
  const [row] = await ctx.db.select().from(products).where(eq(products.id, id)).for('update')
  if (!row) throw productNotFound(id)
  return row
}

export const productNotFound = (id: number) => new OperationError(
  'not_found', `There is no product ${toReference('P', id)}. catalog.list-products shows what exists.`)

function checkPrice(what: string, price: number, compareAtPrice: number | null) {
  if (compareAtPrice === null || compareAtPrice > price) return
  throw new OperationError('invalid_input', `${what}: compareAtPrice (${compareAtPrice}) must be higher than price (${price}). Send null to remove it.`, {
    reason: 'bad_compare_at_price', price, compareAtPrice,
  })
}

/** Checks that the variants fit the options: every option chosen, only known values, no combination twice. */
function checkCombinations(options: ProductOption[], list: ListedVariant[]) {
  const refuse = (message: string) => new OperationError('invalid_input', message, { reason: 'bad_variants' })
  if (!options.length && list.length !== 1) throw refuse('A product without options has exactly one variant. Add options to sell more.')
  if (!list.length) throw refuse('Send at least one variant.')
  const seen = new Set<string>()
  for (const [index, { options: chosen }] of list.entries()) {
    const what = `Variant ${index + 1}`
    const unknown = Object.keys(chosen).find(key => !options.some(option => option.key === key))
    if (unknown) throw refuse(`${what} chooses "${unknown}", which is not an option of this product.`)
    for (const { key, values } of options) {
      if (!values.some(value => value.key === chosen[key])) {
        throw refuse(`${what} needs a value for the option "${key}": one of ${values.map(value => value.key).join(', ')}.`)
      }
    }
    const combination = options.map(option => chosen[option.key]).join('/')
    if (seen.has(combination)) throw refuse(`${what} repeats the combination ${combination || 'without options'}.`)
    seen.add(combination)
  }
}

/** Any fixed number that no other lock in Hojreh uses. */
const SKU_LOCK = 7203042

/** Refuses stock codes that another variant has. Changes of codes wait for each other, so none slips in between. */
async function checkSkus(ctx: OperationContext, wanted: { id?: number, sku: string | null }[]) {
  const codes = wanted.flatMap(item => item.sku?.toLowerCase() ?? [])
  const repeated = codes.find((code, index) => codes.indexOf(code) !== index)
  if (repeated) throw new OperationError('invalid_input', `The SKU "${repeated}" is used twice in this change.`, { reason: 'sku_taken', sku: repeated })
  if (!codes.length) return
  await ctx.db.execute(sql`select pg_advisory_xact_lock(${SKU_LOCK})`)
  const holders = await ctx.db.select({ id: variants.id, sku: variants.sku, productId: variants.productId })
    .from(variants).where(inArray(sql`lower(${variants.sku})`, codes))
  // A variant in this change gives up its old code, so only the others count.
  const taken = holders.find(holder => !wanted.some(item => item.id === holder.id))
  if (taken) {
    const ref = `${toReference('V', taken.id)} of ${toReference('P', taken.productId)}`
    throw new OperationError('conflict', `The SKU "${taken.sku}" already belongs to ${ref}.`, { reason: 'sku_taken', sku: taken.sku, usedBy: ref })
  }
}

/** Two variants may swap codes or options, which row by row would break the unique indexes for a moment. */
async function release(ctx: OperationContext, ids: number[]) {
  if (ids.length) await ctx.db.update(variants).set({ sku: null, options: sql`jsonb_build_object('~', ${variants.id}::text)` }).where(inArray(variants.id, ids))
}

/** Makes the product's options and variants exactly these. Existing variants keep their reference and stock. */
export async function saveVariants(ctx: OperationContext, productId: number, options: ProductOption[], list: ListedVariant[]) {
  checkCombinations(options, list)
  list.forEach((item, index) => checkPrice(`Variant ${index + 1}`, item.price, item.compareAtPrice))
  const existing = await ctx.db.select().from(variants).where(eq(variants.productId, productId)).orderBy(variants.id).for('update')
  const listed = list.flatMap(item => item.variant ?? [])
  const strangers = listed.filter(id => !existing.some(row => row.id === id)).map(id => toReference('V', id))
  if (strangers.length) throw new OperationError('not_found', `${strangers.join(', ')} is not a variant of this product.`, { missing: strangers })
  if (new Set(listed).size !== listed.length) throw new OperationError('invalid_input', 'A variant is listed twice.')
  const forgotten = existing.filter(row => !listed.includes(row.id)).map(row => toReference('V', row.id))
  if (forgotten.length) {
    throw new OperationError('conflict', `${forgotten.join(', ')} would be lost. List every existing variant with its reference. `
      + 'To stop selling one, set active to false; to delete it, use catalog.delete-variant first.', { reason: 'variants_missing', missing: forgotten })
  }
  const withStock = list.find(item => item.variant && item.stock !== undefined)
  if (withStock) {
    throw new OperationError('invalid_input', `${toReference('V', withStock.variant!)} exists already, so its stock changes only with catalog.adjust-stock or catalog.count-stock.`)
  }
  await requireMedia(ctx, list.map(item => item.image), 'image')
  await checkSkus(ctx, list.map(item => ({ id: item.variant, sku: item.sku })))

  await release(ctx, listed)
  const starting: { variantId: number, change: () => number }[] = []
  for (const [position, { variant, stock, image, ...rest }] of list.entries()) {
    const values = { ...rest, position, imageId: image }
    if (variant) {
      await ctx.db.update(variants).set(values).where(eq(variants.id, variant))
    }
    else {
      const [row] = await ctx.db.insert(variants).values({ ...values, productId }).returning({ id: variants.id })
      if (stock) starting.push({ variantId: row!.id, change: () => stock })
    }
  }
  if (starting.length) await moveStock(ctx, starting, 'initial')
}

/** Empty texts are dropped here, so that a missing translation is always absent. */
export function cleanOptions(options: z.output<typeof optionsField>): ProductOption[] {
  return options.map(({ key, name, values }) => ({
    key, name: mergeTranslated(name), values: values.map(value => ({ ...value, label: mergeTranslated(value.label) })),
  }))
}

const state = (options: ProductOption[], rows: VariantRow[]) => ({ options, variants: rows.map(variantView) })

/** Runs a change of one product's variants and records what was different before and after. */
async function changeVariants(
  ctx: OperationContext,
  id: number,
  expectedRevision: number | undefined,
  change: (product: ProductRow) => Promise<ProductOption[] | undefined>,
) {
  const product = await lockProduct(ctx, id)
  const ref = toReference('P', id)
  checkRevision(ref, expectedRevision, product.revision)
  const before = state(product.options, await variantsOf(ctx, id))
  const options = await change(product) ?? product.options
  const revision = product.revision + 1
  await ctx.db.update(products).set({ options, revision, updatedAt: ctx.now }).where(eq(products.id, id))
  await refreshProduct(ctx, id)
  const after = state(options, await variantsOf(ctx, id))
  ctx.audit({ target: ref, before, after })
  return { ref, revision, ...after }
}

export const setVariants = defineOperation({
  name: 'catalog.set-variants',
  description: 'Defines the options of a product, such as color and size, and all of its variants in display order. '
    + 'Give every existing variant with its reference and complete details; ones without a reference are added. '
    + 'For a new price or SKU alone, use catalog.update-variants.',
  kind: 'write',
  input: z.strictObject({
    product: referenceField('P'),
    expectedRevision: revisionField,
    options: optionsField,
    variants: z.array(listedVariant).min(1).max(MAX_VARIANTS),
  }),
  permission: 'catalog.write',
  risk: 'direct',
  needsApproval: needsApprovalForOffer,
  volatile: ['variants.*.stock'],
  newReferences: ['variants.*.ref'],
  facts: offerFacts,
  run: (ctx, { product, expectedRevision, options, variants: list }) => changeVariants(ctx, product, expectedRevision, async () => {
    const clean = cleanOptions(options)
    await saveVariants(ctx, product, clean, list)
    return clean
  }),
})

export const updateVariants = defineOperation({
  name: 'catalog.update-variants',
  description: 'Changes the price, SKU, image or sale state of variants of one product. Send only what changes. '
    + 'To change prices of many products, use catalog.change-prices.',
  kind: 'write',
  input: z.strictObject({
    product: referenceField('P'),
    expectedRevision: revisionField,
    variants: z.array(z.strictObject({
      variant: referenceField('V'),
      price: priceField.optional(),
      compareAtPrice: compareAtField.optional(),
      sku: skuField.nullable().optional(),
      active: z.boolean().optional().describe('Whether it is offered for sale'),
      image: imageField.optional(),
    })).min(1).max(MAX_VARIANTS).refine(eachOnce('variant'), 'A variant is listed twice'),
  }),
  permission: 'catalog.write',
  risk: 'direct',
  needsApproval: needsApprovalForOffer,
  volatile: ['variants.*.stock'],
  facts: offerFacts,
  run: (ctx, { product, expectedRevision, variants: list }) => changeVariants(ctx, product, expectedRevision, async () => {
    const rows = await ctx.db.select().from(variants).where(eq(variants.productId, product)).orderBy(variants.id).for('update')
    const next = list.map(({ variant, image, ...patch }) => {
      const row = rows.find(item => item.id === variant)
      const ref = toReference('V', variant)
      if (!row) throw new OperationError('not_found', `${ref} is not a variant of ${toReference('P', product)}.`, { missing: [ref] })
      const given = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
      const merged = { ...row, ...given, imageId: image === undefined ? row.imageId : image } as VariantRow
      checkPrice(ref, merged.price, merged.compareAtPrice)
      return merged
    })
    await requireMedia(ctx, list.map(item => item.image), 'image')
    await checkSkus(ctx, next)
    await release(ctx, next.map(row => row.id))
    for (const { id, sku, options, price, compareAtPrice, active, imageId } of next) {
      await ctx.db.update(variants).set({ sku, options, price, compareAtPrice, active, imageId }).where(eq(variants.id, id))
    }
    return undefined
  }),
})

/** For approving a deletion: what the product is called, and what is in stock now rather than when the agent asked. */
export async function stockFacts(ctx: ReviewContext, product: number, variant?: number): Promise<ReviewFacts> {
  const [row] = await ctx.db.select({ title: products.title }).from(products).where(eq(products.id, product))
  if (!row) throw productNotFound(product)
  const rows = (await variantsOf(ctx, product)).filter(({ id }) => variant === undefined || id === variant)
  return {
    summary: [{ name: 'stock', value: rows.reduce((sum, { stock }) => sum + stock, 0) }],
    titles: { [toReference('P', product)]: row.title },
  }
}

async function requireDeletable(ctx: ReviewContext, product: number, variant: number): Promise<VariantRow> {
  const rows = await variantsOf(ctx, product)
  const ref = toReference('V', variant)
  const row = rows.find(row => row.id === variant)
  if (!row) throw new OperationError('not_found', `${ref} is not a variant of ${toReference('P', product)}.`, { missing: [ref] })
  if (rows.length === 1) throw new OperationError('conflict', `${ref} is the only variant of this product. Archive or delete the product instead.`)
  await requireNotHeld(ctx, [variant])
  return row
}

export const deleteVariant = defineOperation({
  name: 'catalog.delete-variant',
  description: 'Deletes a variant with its stock history for good. A product keeps at least one. To only stop selling it, '
    + 'set active to false with catalog.update-variants.',
  kind: 'write',
  input: z.strictObject({ product: referenceField('P'), variant: referenceField('V') }),
  permission: 'catalog.write',
  risk: 'approval',
  review: async (ctx, { product, variant }) => {
    const { options } = await lockProduct(ctx, product)
    await requireDeletable(ctx, product, variant)
    const rows = await variantsOf(ctx, product)
    return [{ target: toReference('P', product), before: state(options, rows), after: state(options, rows.filter(row => row.id !== variant)) }]
  },
  volatile: ['variants.*.stock'],
  facts: (ctx, { product, variant }) => stockFacts(ctx, product, variant),
  run: (ctx, { product, variant }) => changeVariants(ctx, product, undefined, async () => {
    await requireDeletable(ctx, product, variant)
    await ctx.db.delete(variants).where(eq(variants.id, variant))
    return undefined
  }),
})

export const variantOperations = [setVariants, updateVariants, deleteVariant] as const
