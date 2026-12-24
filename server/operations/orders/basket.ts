import { createHash } from 'node:crypto'
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { deliveryMoney, deliveryPrice, isCollected } from '../../../shared/delivery'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { secretField } from '../../../shared/private-fields'
import { referenceField, toReference } from '../../../shared/references'
import { MAX_AMOUNT } from '../../../shared/selling'
import type { Selling } from '../../../shared/selling'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import { basketItems, baskets, orders, products, variants } from '../../db/schema'
import type { ProductOption } from '../../db/schema'
import { hashToken, newToken } from '../../security/tokens'
import { money, slugIn } from '../catalog/listing'
import type { Reader } from '../catalog/listing'
import { coverImages } from '../catalog/products'
import { sellableStock } from '../catalog/stock'
import { readerFor } from '../catalog/storefront'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { loadMedia, publicMedia } from '../media/view'
import { readSelling } from '../selling'
import { discountAmount, findDiscount, readCode } from './discounts'

export const BASKET_DAYS = 30
const LIFE = BASKET_DAYS * 24 * 60 * 60 * 1000
const MAX_LINES = 50

type BasketRow = typeof baskets.$inferSelect

/** A line as it is now, whatever the visitor saw before. */
export interface Line {
  variantId: number
  productId: number
  title: Translated
  options: { name: Translated, label: Translated }[]
  sku: string | null
  imageId: number | null
  slug: Translated
  price: number
  /** What can be bought now, up to what the visitor asked for. 0 when it is gone. */
  quantity: number
  /** The most that can be chosen now. */
  most: number
  /** What the visitor asked for, and the price they saw. */
  wanted: number
  seenPrice: number
}

export interface Basket {
  row: BasketRow | null
  lines: Line[]
  selling: Selling
  subtotal: number
  discount: { id: number | null, code: string, amount: number, problem: Awaited<ReturnType<typeof findDiscount>>['problem'] } | null
}

export async function findBasket(ctx: OperationContext, token: string | null | undefined, lock = false): Promise<BasketRow | null> {
  if (!token) return null
  const query = ctx.db.select().from(baskets).where(eq(baskets.tokenHash, hashToken(token)))
  const [row] = await (lock ? query.for('update') : query)
  return row && row.expiresAt > ctx.now ? row : null
}

/** The names of a variant's choices, such as color: red. */
function chosenOptions(options: ProductOption[], chosen: Record<string, string>) {
  return options.flatMap(({ key, name, values }) => {
    const value = values.find(item => item.key === chosen[key])
    return value ? [{ name, label: value.label }] : []
  })
}

/**
 * Works everything out again from the catalog: prices, stock, limits and the discount. Nothing the browser or the
 * stored basket says about them counts. With `lock`, the products and variants stay as they are until this transaction
 * ends. Locks are taken in the order of the whole shop: discount, products, variants by id.
 */
export async function loadBasket(ctx: OperationContext, row: BasketRow | null, options: { lock?: boolean, phone?: string } = {}): Promise<Basket> {
  const selling = await readSelling(ctx)
  const items = row
    ? await ctx.db.select().from(basketItems).where(eq(basketItems.basketId, row.id)).orderBy(basketItems.addedAt, basketItems.variantId)
    : []
  const ids = items.map(item => item.variantId)
  // Locked before the prices are read, since what the code allows is checked with them.
  if (options.lock && row?.discountCode) await findDiscount(ctx, row.discountCode, { subtotal: 0, lock: true })
  if (options.lock && ids.length) {
    const owners = await ctx.db.select({ id: variants.productId }).from(variants).where(inArray(variants.id, ids))
    await ctx.db.select({ id: products.id }).from(products).where(inArray(products.id, owners.map(owner => owner.id))).orderBy(products.id).for('share')
    await ctx.db.select({ id: variants.id }).from(variants).where(inArray(variants.id, ids)).orderBy(variants.id).for('no key update')
  }
  // A query of its own: one that waited for a lock still counts the reservations from before the wait.
  const found = ids.length
    ? await ctx.db.select({ variant: variants, product: products, sellable: sellableStock.mapWith(Number) })
        .from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, ids))
    : []
  const lines = items.map((item): Line => {
    const match = found.find(({ variant }) => variant.id === item.variantId)
    const base = { variantId: item.variantId, wanted: item.quantity, seenPrice: item.seenPrice }
    if (!match || !match.variant.active || match.product.status !== 'active') {
      return { ...base, productId: 0, title: item.title, options: [], sku: null, imageId: null, slug: {}, price: item.seenPrice, quantity: 0, most: 0 }
    }
    const { variant, product, sellable } = match
    const most = Math.max(0, Math.min(sellable, selling.limits.perItem))
    return {
      ...base,
      productId: product.id,
      title: product.title,
      options: chosenOptions(product.options, variant.options),
      sku: variant.sku,
      imageId: variant.imageId,
      slug: product.slug,
      price: variant.price,
      quantity: Math.min(item.quantity, most),
      most,
    }
  })
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.quantity, 0)
  const code = row?.discountCode ?? null
  let discount: Basket['discount'] = null
  if (code && subtotal > 0) {
    const { row: rule, problem } = await findDiscount(ctx, code, { subtotal, phone: options.phone })
    discount = { id: rule?.id ?? null, code, amount: rule && !problem ? discountAmount(rule, subtotal) : 0, problem }
  }
  return { row, lines, selling, subtotal, discount }
}

/** Whether something is not as the visitor last saw it. They have to see it before they can order. */
export const isChanged = (line: Line) => line.quantity !== line.wanted || line.price !== line.seenPrice

/**
 * Names exactly these goods at these prices. The checkout sends it back, so that nobody orders something they have not
 * seen, such as after a change in another tab that costs the same.
 */
export function fingerprintOf({ lines, discount, selling }: Pick<Basket, 'lines' | 'discount' | 'selling'>): string {
  const goods = lines.map(line => [line.variantId, line.quantity, line.price]).sort((a, b) => a[0]! - b[0]!)
  // Free delivery and one that the carrier collects make the same total.
  const collected = selling.delivery.filter(method => method.active && method.priceType === 'collect').map(method => method.id)
  return createHash('sha256').update(JSON.stringify([goods, discount?.code ?? null, discount?.amount ?? 0, ...collected.length ? [collected] : []])).digest('base64url').slice(0, 22)
}

/** The basket as the browser gets it. */
export async function basketView(ctx: OperationContext, basket: Basket, reader: Reader) {
  const text = (value: Translated) => pickTranslation(value, reader.language, reader.fallback)
  const { lines, selling, subtotal, discount } = basket
  const covers = await coverImages(ctx, [...new Set(lines.map(line => line.productId))].filter(Boolean), 1)
  const imageOf = (line: Line) => line.imageId ?? covers.get(line.productId)?.[0] ?? null
  const pictures = publicMedia(await loadMedia(ctx, lines.map(imageOf)), reader.language, reader.fallback)
  const goods = subtotal - (discount?.amount ?? 0)
  return {
    lines: lines.map(line => ({
      variant: toReference('V', line.variantId),
      title: text(line.title),
      slug: line.productId ? slugIn(line.slug, reader) : null,
      options: line.options.map(option => ({ name: text(option.name), label: text(option.label) })),
      image: pictures.image(imageOf(line)),
      price: money(line.price),
      quantity: line.quantity,
      most: line.most,
      total: money(line.price * line.quantity),
      changes: [
        ...line.quantity === 0 ? [{ type: 'gone' as const }] : line.quantity !== line.wanted ? [{ type: 'quantity' as const, before: line.wanted }] : [],
        ...line.quantity > 0 && line.price !== line.seenPrice ? [{ type: 'price' as const, before: money(line.seenPrice) }] : [],
      ],
    })),
    /** Pieces, for the number on the basket button. */
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    changed: lines.some(isChanged),
    fingerprint: fingerprintOf(basket),
    subtotal: money(subtotal),
    discount: discount && { code: discount.code, amount: money(discount.amount), problem: discount.problem },
    /** The goods after the discount, without delivery. */
    goods: money(goods),
    delivery: selling.delivery.filter(method => method.active).map(method => ({
      id: method.id,
      name: text(method.name),
      description: text(method.description),
      regions: method.regions,
      price: deliveryMoney(deliveryPrice(method, goods), isCollected(method, goods)),
      /** How much more has to be in the basket for it to be free. Null when it is free already or never. */
      freeAfter: method.freeOver !== null && goods < method.freeOver && method.price !== 0 ? money(method.freeOver - goods) : null,
    })),
    minimum: subtotal < selling.limits.minimum ? money(selling.limits.minimum) : null,
    ordering: { open: selling.ordering.open, message: text(selling.ordering.message) },
  }
}

export type BasketView = Awaited<ReturnType<typeof basketView>>

const common = {
  basket: secretField('The visitor\'s basket token, from its cookie', { max: 200 }).nullable(),
  language: z.enum(LANGUAGE_CODES),
}

async function answer(ctx: OperationContext, row: BasketRow | null, reader: Reader) {
  return basketView(ctx, await loadBasket(ctx, row), reader)
}

export const getBasket = defineOperation({
  name: 'basket.get',
  description: 'A visitor\'s basket, worked out again from the catalog.',
  kind: 'read',
  input: z.strictObject(common),
  permission: 'public',
  risk: 'direct',
  run: async (ctx, { basket, language }) => answer(ctx, await findBasket(ctx, basket), await readerFor(ctx, language)),
})

/** Refuses more than can be bought, with the number that can. */
function checkQuantity(line: Pick<Line, 'most'>, quantity: number, selling: Selling) {
  if (quantity <= line.most) return
  if (line.most === 0) throw new OperationError('conflict', 'This is not available any more.', { reason: 'sold_out' })
  throw new OperationError('conflict', `At most ${line.most} can be bought.`, {
    reason: line.most === selling.limits.perItem ? 'item_limit' : 'not_enough_stock', most: line.most,
  })
}

const keep = (ctx: OperationContext, row: BasketRow) =>
  ctx.db.update(baskets).set({ expiresAt: new Date(ctx.now.getTime() + LIFE) }).where(eq(baskets.id, row.id))

const withItem = (row: BasketRow, variantId: number) => and(eq(basketItems.basketId, row.id), eq(basketItems.variantId, variantId))

export const addToBasket = defineOperation({
  name: 'basket.add',
  description: 'Puts a variant into a visitor\'s basket, and starts one when there is none.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({ ...common, variant: referenceField('V'), quantity: z.int().min(1).max(1000).default(1) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language, variant, quantity }) {
    const reader = await readerFor(ctx, language)
    let row = await findBasket(ctx, token, true)
    let started: string | null = null
    if (!row) {
      started = newToken('basket')
      ctx.markSecret(started)
      const [created] = await ctx.db.insert(baskets).values({
        tokenHash: hashToken(started), createdAt: ctx.now, expiresAt: new Date(ctx.now.getTime() + LIFE),
      }).returning()
      row = created!
    }
    const [target] = await ctx.db.select({ title: products.title, price: variants.price }).from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(variants.id, variant), variants.active, eq(products.status, 'active')))
    if (!target) throw new OperationError('conflict', 'This is not available any more.', { reason: 'sold_out' })
    await ctx.db.insert(basketItems).values({
      basketId: row.id, variantId: variant, quantity, seenPrice: target.price, title: target.title, addedAt: ctx.now,
    }).onConflictDoUpdate({
      target: [basketItems.basketId, basketItems.variantId], set: { quantity: sql`least(${basketItems.quantity} + excluded.quantity, 100000)` },
    })
    const loaded = await loadBasket(ctx, row)
    if (loaded.lines.length > MAX_LINES) throw new OperationError('conflict', `A basket holds at most ${MAX_LINES} different things.`, { reason: 'basket_full' })
    const line = loaded.lines.find(item => item.variantId === variant)!
    checkQuantity(line, line.wanted, loaded.selling)
    if (!started) await keep(ctx, row)
    return { started, basket: await basketView(ctx, loaded, reader) }
  },
})

export const setInBasket = defineOperation({
  name: 'basket.set',
  description: 'Changes how many of a variant are in a visitor\'s basket; 0 takes it out.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({ ...common, variant: referenceField('V'), quantity: z.int().min(0).max(1000) }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language, variant, quantity }) {
    const reader = await readerFor(ctx, language)
    const row = await findBasket(ctx, token, true)
    if (row && quantity === 0) {
      await ctx.db.delete(basketItems).where(withItem(row, variant))
    }
    else if (row) {
      const { lines, selling } = await loadBasket(ctx, row)
      const line = lines.find(item => item.variantId === variant)
      // Taken out in another tab. The answer shows what is there now.
      if (line) {
        checkQuantity(line, quantity, selling)
        await ctx.db.update(basketItems).set({ quantity }).where(withItem(row, variant))
      }
    }
    if (row) await keep(ctx, row)
    return answer(ctx, row, reader)
  },
})

export const acceptBasket = defineOperation({
  name: 'basket.accept',
  description: 'Records that the visitor has seen the changes of prices and quantities.',
  kind: 'write',
  quiet: true,
  input: z.strictObject(common),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language }) {
    const reader = await readerFor(ctx, language)
    const row = await findBasket(ctx, token, true)
    if (row) {
      for (const line of (await loadBasket(ctx, row)).lines.filter(isChanged)) {
        if (line.quantity === 0) await ctx.db.delete(basketItems).where(withItem(row, line.variantId))
        else await ctx.db.update(basketItems).set({ quantity: line.quantity, seenPrice: line.price }).where(withItem(row, line.variantId))
      }
      await keep(ctx, row)
    }
    return answer(ctx, row, reader)
  },
})

export const setBasketDiscount = defineOperation({
  name: 'basket.set-discount',
  description: 'Uses a discount code for a visitor\'s basket, or none.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({ ...common, code: z.string().max(60).transform(readCode).nullable() }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { basket: token, language, code }) {
    const reader = await readerFor(ctx, language)
    const row = await findBasket(ctx, token, true)
    if (!row) return answer(ctx, null, reader)
    if (code) {
      const { subtotal } = await loadBasket(ctx, row)
      const { row: rule, problem } = await findDiscount(ctx, code, { subtotal })
      if (problem) {
        throw new OperationError('invalid_input', `This code cannot be used: ${problem}.`, {
          reason: `discount_${problem}`, ...problem === 'minimum' && { minimum: rule!.minimum },
        })
      }
    }
    await ctx.db.update(baskets).set({ discountCode: code }).where(eq(baskets.id, row.id))
    return answer(ctx, { ...row, discountCode: code }, reader)
  },
})

/** For the hourly job. An order keeps its own copy of everything, so a basket can always go. */
export const cleanBaskets = defineOperation({
  name: 'basket.clean',
  description: 'Deletes baskets that nobody came back to, and forgets where orders came from after a day.',
  kind: 'write',
  quiet: true,
  input: z.strictObject({}),
  permission: 'orders.write',
  risk: 'never',
  async run(ctx) {
    const { rowCount } = await ctx.db.delete(baskets).where(lt(baskets.expiresAt, ctx.now))
    await ctx.db.update(orders).set({ source: null }).where(and(isNotNull(orders.source), lt(orders.placedAt, new Date(ctx.now.getTime() - 24 * 60 * 60 * 1000))))
    return { deleted: rowCount ?? 0 }
  },
})

/** Sums stay exact integers far beyond this. It only keeps a mistake in a price from becoming an order. */
export function checkAmount(total: number) {
  if (total > MAX_AMOUNT) throw new OperationError('conflict', 'The order is too large.', { reason: 'too_large' })
}

export const basketOperations = [getBasket, addToBasket, setInBasket, acceptBasket, setBasketDiscount] as const
