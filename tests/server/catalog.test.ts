import { and, eq, sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../server/db/client'
import { auditLog, categories, stockMovements, variants } from '../../server/db/schema'
import { VISITOR } from '../../server/operations/actor'
import { catalogOperations } from '../../server/operations/catalog'
import { createCategory, deleteCategory, getCategory, listCategories, moveCategory, updateCategory } from '../../server/operations/catalog/categories'
import { changePrices, previewPrices, roundPrice } from '../../server/operations/catalog/prices'
import { createProduct, deleteProduct, getProduct, listProducts, updateProduct } from '../../server/operations/catalog/products'
import { adjustStock, countStock, listStockMovements, moveStock } from '../../server/operations/catalog/stock'
import { getPublicCategory, getPublicProduct } from '../../server/operations/catalog/storefront'
import { deleteVariant, setVariants, updateVariants } from '../../server/operations/catalog/variants'
import type { RunOperation } from '../../server/operations/runner'
import { EDITOR, mcpActor, OWNER, testDatabase } from '../support/database'

vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)

let pool: pg.Pool
let db: Database
let run: RunOperation
beforeAll(async () => { ({ pool, db, run } = await testDatabase()) })
afterAll(() => pool.end())

const category = async (en: string, parent?: string) => (await run(createCategory, { name: { en }, parent }, EDITOR)).ref
const product = (en: string, more: object = {}) =>
  run(createProduct, { title: { en }, variants: [{ price: 1000 }], ...more }, EDITOR)
const stockOf = async (ref: string) => (await run(getProduct, { product: ref }, EDITOR)).variants.map(variant => variant.stock)

describe('categories', () => {
  it('nest three levels and no more, also when a subtree moves', async () => {
    const a = await category('A')
    const b = await category('B', a)
    const c = await category('C', b)
    await expect(category('D', c)).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'too_deep' } })

    const x = await category('X')
    const y = await category('Y', x)
    await expect(run(moveCategory, { category: x, parent: b }, EDITOR)).rejects.toMatchObject({ details: { reason: 'too_deep' } })
    expect(await run(moveCategory, { category: x, parent: a }, EDITOR)).toMatchObject({ parent: a })
    expect((await run(getCategory, { category: y }, EDITOR)).path.map(item => item.ref)).toEqual([a, x, y])
  })

  it('cannot be moved into themselves', async () => {
    const a = await category('Loop A')
    const b = await category('Loop B', a)
    for (const parent of [a, b]) {
      await expect(run(moveCategory, { category: a, parent }, EDITOR)).rejects.toMatchObject({ details: { reason: 'cycle' } })
    }
  })

  it('stay a tree of three levels under many moves at once', async () => {
    const refs: string[] = []
    for (let index = 0; index < 8; index++) refs.push(await category(`Race ${index}`))
    const moves = Array.from({ length: 80 }, (_, index) => run(moveCategory, {
      category: refs[index % 8], parent: refs[(index * 5 + 3) % 8 === index % 8 ? (index + 1) % 8 : (index * 5 + 3) % 8],
    }, EDITOR))
    const results = await Promise.allSettled(moves)
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason.code)
    expect(new Set(failures)).toEqual(new Set(['invalid_input']))
    expect(results.some(result => result.status === 'fulfilled')).toBe(true)

    const rows = await db.select().from(categories)
    for (const row of rows) {
      let depth = 1
      for (let at = row; at.parentId; at = rows.find(other => other.id === at.parentId)!) expect(++depth).toBeLessThanOrEqual(3)
    }
    // Every category is still reachable from the top.
    const count = (list: { children: unknown[] }[]): number => list.reduce((sum, node) => sum + 1 + count(node.children as never), 0)
    expect(count((await run(listCategories, {}, EDITOR)).categories)).toBe(rows.length)
  })

  it('keep the order they are given', async () => {
    const parent = await category('Ordered')
    const [a, b, c] = [await category('1', parent), await category('2', parent), await category('3', parent)]
    await run(moveCategory, { category: c, position: 0 }, EDITOR)
    await run(moveCategory, { category: a, position: 1 }, EDITOR)
    const find = (list: Awaited<ReturnType<typeof tree>>): typeof list[number] | undefined => list.find(node => node.ref === parent)
    const tree = async () => (await run(listCategories, {}, EDITOR)).categories
    expect(find(await tree())!.children.map(node => node.ref)).toEqual([c, a, b])
  })

  it('change only what is sent, refuse stale edits, and are deleted only when empty of subcategories', async () => {
    const ref = await category('Edited')
    const changed = await run(updateCategory, { category: ref, expectedRevision: 1, name: { fa: 'ویرایش' }, visible: false }, EDITOR)
    expect(changed).toMatchObject({ name: { en: 'Edited', fa: 'ویرایش' }, slug: { en: 'edited', fa: 'ویرایش' }, visible: false, revision: 2 })
    await expect(run(updateCategory, { category: ref, expectedRevision: 1, visible: true }, EDITOR)).rejects.toMatchObject({ code: 'conflict' })
    await expect(run(updateCategory, { category: ref, name: { en: null, fa: null } }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })

    const child = await category('Child', ref)
    await expect(run(deleteCategory, { category: ref }, EDITOR)).rejects.toMatchObject({ code: 'conflict', details: { children: [child] } })
    const inside = await product('Inside', { categories: [child] })
    expect(await run(deleteCategory, { category: child }, EDITOR)).toEqual({ deleted: child, productsRemovedFromIt: 1 })
    expect((await run(getProduct, { product: inside.ref }, EDITOR)).categories).toEqual([])
    await expect(run(getCategory, { category: child }, EDITOR)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('products', () => {
  it('without options have one variant; with options need every choice', async () => {
    const simple = await product('Plain', { variants: [{ price: 5000, compareAtPrice: 7000, stock: 3, sku: 'PL-۱' }] })
    expect(simple).toMatchObject({ status: 'draft', slug: { en: 'plain' }, variants: [{ price: 5000, stock: 3, sku: 'PL-1', options: {} }] })

    const options = [{ key: 'color', name: { en: 'Color' }, values: [{ key: 'red', label: { en: 'Red' }, swatch: '#AA0000' }, { key: 'blue', label: { en: 'Blue' } }] }]
    const wrong: [object[], object[]][] = [
      [[], [{ price: 1 }, { price: 2 }]],
      [options, [{ price: 1 }]],
      [options, [{ price: 1, options: { color: 'green' } }]],
      [options, [{ price: 1, options: { color: 'red', size: 'm' } }]],
      [options, [{ price: 1, options: { color: 'red' } }, { price: 2, options: { color: 'red' } }]],
      [[], [{ price: 10, compareAtPrice: 10 }]],
      [[], [{ price: 1.5 }]],
      [[], [{ price: -1 }]],
    ]
    for (const [chosen, list] of wrong) {
      await expect(product('Wrong', { options: chosen, variants: list }), JSON.stringify(list)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    await expect(product('Same code', { variants: [{ price: 1, sku: 'pl-1' }] })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'sku_taken' } })
  })

  it('get options later, keeping the first variant with its reference and stock', async () => {
    const { ref, variants: [first] } = await product('Grows', { variants: [{ price: 100, stock: 4 }] })
    const options = [{ key: 'size', name: { en: 'Size' }, values: [{ key: 's', label: { en: 'S' } }, { key: 'm', label: { en: 'M' } }] }]
    await expect(run(setVariants, { product: ref, options, variants: [{ price: 100, options: { size: 's' } }] }, EDITOR))
      .rejects.toMatchObject({ code: 'conflict', details: { missing: [first!.ref] } })
    const grown = await run(setVariants, {
      product: ref, options, variants: [{ variant: first!.ref, price: 100, options: { size: 'm' }, sku: 'G-M' }, { price: 90, options: { size: 's' }, sku: 'G-S', stock: 2 }],
    }, EDITOR)
    expect(grown.variants).toMatchObject([{ ref: first!.ref, stock: 4, options: { size: 'm' } }, { stock: 2, options: { size: 's' } }])

    // Swapping codes and options must not trip over the unique indexes.
    const [m, s] = grown.variants
    const swapped = await run(setVariants, {
      product: ref, options, variants: [{ variant: m!.ref, price: 100, options: { size: 's' }, sku: 'G-S' }, { variant: s!.ref, price: 90, options: { size: 'm' }, sku: 'G-M' }],
    }, EDITOR)
    expect(swapped.variants.map(variant => [variant.ref, variant.sku, variant.stock])).toEqual([[m!.ref, 'G-S', 4], [s!.ref, 'G-M', 2]])

    await run(deleteVariant, { product: ref, variant: s!.ref }, OWNER)
    await expect(run(deleteVariant, { product: ref, variant: m!.ref }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
  })

  it('gives one of two simultaneous claims of a SKU or address, and a clear refusal to the other', async () => {
    const results = await Promise.allSettled(Array.from({ length: 5 }, (_, index) =>
      product(`Claim ${index}`, { slug: { en: 'same-address' }, variants: [{ price: 1, sku: 'SAME' }] })))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'conflict' })
    const titles = await Promise.all(Array.from({ length: 5 }, () => product('Same title')))
    expect(titles.map(item => item.slug.en).sort()).toEqual(['same-title', 'same-title-2', 'same-title-3', 'same-title-4', 'same-title-5'])
  })

  it('update a price without touching the rest, and record it', async () => {
    const { ref, variants: [variant] } = await product('Priced', { variants: [{ price: 100, compareAtPrice: 150, sku: 'PR' }] })
    await expect(run(updateVariants, { product: ref, variants: [{ variant: variant!.ref, price: 200 }] }, EDITOR))
      .rejects.toMatchObject({ details: { reason: 'bad_compare_at_price' } })
    const changed = await run(updateVariants, { product: ref, expectedRevision: 1, variants: [{ variant: variant!.ref, price: 120 }] }, EDITOR)
    expect(changed).toMatchObject({ revision: 2, variants: [{ price: 120, compareAtPrice: 150, sku: 'PR' }] })
    const [row] = await db.select().from(auditLog).where(and(eq(auditLog.operation, 'catalog.update-variants'), eq(auditLog.target, ref)))
    expect(row).toMatchObject({ before: { variants: [{ price: 100 }] }, after: { variants: [{ price: 120 }] } })
  })

  it('are found by staff through words, SKU, reference, category, stock and missing texts', async () => {
    const top = await category('Shelf')
    const inner = await category('Inner shelf', top)
    const { ref } = await product('كيف چرمي', { categories: [inner], variants: [{ price: 10, stock: 2, sku: 'BAG-77' }] })
    for (const input of [{ query: 'کیف چرمی' }, { query: 'bag77' }, { query: 'bag-۷۷' }, { query: ref.toLowerCase() }, { category: top }, { category: top, stock: 'low' }]) {
      expect((await run(listProducts, input, EDITOR)).products.map(item => item.ref), JSON.stringify(input)).toEqual([ref])
    }
    expect((await run(listProducts, { query: '!!' }, EDITOR)).total).toBe(0)
    expect((await run(listProducts, { category: top, missingLanguage: 'fa' }, EDITOR)).total).toBe(1)
    const named = await run(createProduct, { title: { fa: 'فقط نام' }, variants: [{ price: 1 }] }, EDITOR)
    const missing = async (missingText?: 'title' | 'description') =>
      (await run(listProducts, { query: named.ref, missingLanguage: 'fa', missingText }, EDITOR)).total
    expect([await missing(), await missing('description'), await missing('title')]).toEqual([1, 1, 0])
    await run(deleteProduct, { product: named.ref }, EDITOR)
    const first = await run(listProducts, { limit: 2 }, EDITOR)
    const second = await run(listProducts, { limit: 2, before: first.next }, EDITOR)
    expect(new Set([...first.products, ...second.products].map(item => item.ref)).size).toBe(4)
  })
})

describe('stock', () => {
  it('takes exactly what is there when many sell at once, and never goes below zero', async () => {
    const { ref, variants: [variant] } = await product('Rush', { variants: [{ price: 1, stock: 10 }] })
    const results = await Promise.allSettled(Array.from({ length: 25 }, () =>
      run(adjustStock, { items: [{ variant: variant!.ref, change: -1 }], reason: 'sold-elsewhere' }, EDITOR)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(10)
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'conflict', details: { reason: 'not_enough_stock', stock: 0 } })
    expect(await stockOf(ref)).toEqual([0])

    const id = Number(variant!.ref.slice(2))
    const [sum] = await db.select({ change: sql<number>`sum(${stockMovements.change})::int` }).from(stockMovements).where(eq(stockMovements.variantId, id))
    expect(sum!.change).toBe(0)
    const { movements } = await run(listStockMovements, { variant: variant!.ref, limit: 3 }, EDITOR)
    expect(movements[0]).toMatchObject({ change: -1, stockAfter: 0, reason: 'sold-elsewhere', by: 'Editor' })
  })

  it('is saved for all items or none, in any order without deadlock', async () => {
    const a = await product('Pair A', { variants: [{ price: 1, stock: 50 }] })
    const b = await product('Pair B', { variants: [{ price: 1, stock: 50 }] })
    const items = [a, b].map(item => ({ variant: item.variants[0]!.ref, change: -1 }))
    await Promise.all(Array.from({ length: 20 }, (_, index) =>
      run(adjustStock, { items: index % 2 ? items : items.toReversed(), reason: 'lost' }, EDITOR)))
    expect([await stockOf(a.ref), await stockOf(b.ref)]).toEqual([[30], [30]])
    await expect(run(adjustStock, { items: [items[0], { ...items[1]!, change: -31 }], reason: 'lost' }, EDITOR)).rejects.toMatchObject({ code: 'conflict' })
    expect(await stockOf(a.ref)).toEqual([30])
  })

  it('adds up changes of one variant in the same call, as two lines of a basket are', async () => {
    const { ref, variants: [variant] } = await product('Twice', { variants: [{ price: 1, stock: 5 }] })
    const variantId = Number(variant!.ref.slice(2))
    const twice = (change: number) => db.transaction(tx => moveStock(
      { db: tx, now: new Date(), actor: EDITOR } as never, [{ variantId, change: () => change }, { variantId, change: () => change }], 'lost'))
    await expect(twice(-3)).rejects.toMatchObject({ details: { reason: 'not_enough_stock', stock: 2 } })
    expect(await stockOf(ref)).toEqual([5])
    expect((await twice(-2)).map(item => item.stock)).toEqual([3, 1])
    expect(await stockOf(ref)).toEqual([1])
    const { movements } = await run(listStockMovements, { variant: variant!.ref }, EDITOR)
    expect(movements.map(item => [item.change, item.stockAfter])).toEqual([[-2, 1], [-2, 3], [5, 5]])
  })

  it('and deletion of the product do not lock each other up', async () => {
    const options = [{ key: 'n', name: { en: 'N' }, values: Array.from({ length: 12 }, (_, index) => ({ key: `v${index}`, label: { en: `V${index}` } })) }]
    for (let round = 0; round < 6; round++) {
      const { ref, variants: list } = await product(`Contested ${round}`, { options, variants: options[0]!.values.map(({ key }) => ({ price: 1, stock: 9, options: { n: key } })) })
      // Rewritten in reverse, so that the table's own order is not the order of the ids.
      for (const item of list.toReversed()) await run(adjustStock, { items: [{ variant: item.ref, change: 1 }], reason: 'received' }, EDITOR)
      const items = list.map(item => ({ variant: item.ref, change: -1 }))
      const results = await Promise.allSettled([
        ...Array.from({ length: 5 }, () => run(adjustStock, { items, reason: 'lost' }, EDITOR)), run(deleteProduct, { product: ref }, EDITOR),
        ...Array.from({ length: 5 }, () => run(adjustStock, { items, reason: 'lost' }, EDITOR)),
      ])
      for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'not_found' })
    }
  })

  it('refuses a count made before the last sale', async () => {
    const { ref, variants: [variant] } = await product('Counted', { variants: [{ price: 1, stock: 5 }] })
    const count = { variant: variant!.ref, expected: 5, counted: 7 }
    await run(adjustStock, { items: [{ variant: variant!.ref, change: -1 }], reason: 'sold-elsewhere' }, EDITOR)
    await expect(run(countStock, { items: [count] }, EDITOR)).rejects.toMatchObject({ details: { reason: 'stock_changed', stock: 4 } })
    await run(countStock, { items: [{ ...count, expected: 4 }], note: 'Shelf' }, EDITOR)
    expect(await stockOf(ref)).toEqual([7])
  })

  it('cannot be set through variants', async () => {
    const { ref, variants: [variant] } = await product('Sneaky', { variants: [{ price: 1, stock: 5 }] })
    await expect(run(setVariants, { product: ref, options: [], variants: [{ variant: variant!.ref, price: 1, stock: 99 }] }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(run(updateVariants, { product: ref, variants: [{ variant: variant!.ref, stock: 99 }] }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(db.update(variants).set({ stock: -1 })).rejects.toThrow()
  })
})

describe('addresses', () => {
  const visit = (slug: string, language = 'en') => run(getPublicProduct, { language, slug }, VISITOR)

  it('redirect straight to the newest one, per language, without loops', async () => {
    const { ref } = await product('First name', { title: { en: 'First name', fa: 'نام اول' }, status: 'active' })
    for (const slug of ['second-name', 'third-name', 'second-name', 'fourth-name']) await run(updateProduct, { product: ref, slug: { en: slug } }, EDITOR)
    for (const old of ['first-name', 'second-name', 'third-name']) expect(await visit(old)).toEqual({ type: 'redirect', slug: 'fourth-name' })
    expect(await visit('fourth-name')).toMatchObject({ type: 'product', product: { slugs: { en: 'fourth-name', fa: 'نام-اول' } } })
    // The Persian address did not change, and each language leads to its own.
    expect(await visit('نام-اول', 'fa')).toMatchObject({ type: 'product' })
    expect(await visit('fourth-name', 'fa')).toEqual({ type: 'redirect', slug: 'نام-اول' })

    // Going back to an old address turns the redirect around instead of making a loop.
    await run(updateProduct, { product: ref, slug: { en: 'first-name' } }, EDITOR)
    expect(await visit('first-name')).toMatchObject({ type: 'product' })
    expect(await visit('fourth-name')).toEqual({ type: 'redirect', slug: 'first-name' })
    expect((await run(getProduct, { product: ref }, EDITOR)).oldSlugs.sort()).toEqual(['fourth-name', 'second-name', 'third-name'])
  })

  it('stay with their owner, and another spelling redirects', async () => {
    const { ref } = await product('Owner of address', { status: 'active' })
    await run(updateProduct, { product: ref, slug: { en: 'new-home' } }, EDITOR)
    const other = await product('Other', { status: 'active' })
    for (const slug of [{ en: 'owner-of-address' }, { fa: 'new-home' }]) {
      await expect(run(updateProduct, { product: other.ref, slug }, EDITOR)).rejects.toMatchObject({ code: 'conflict', details: { usedBy: ref } })
    }
    expect(await visit('New-Home')).toEqual({ type: 'redirect', slug: 'new-home' })
  })

  it('wanted by two products in crossed languages go to one, and the other is told', async () => {
    for (let round = 0; round < 15; round++) {
      const [x, y] = [`cross-x-${round}`, `cross-y-${round}`]
      const results = await Promise.allSettled([[x, y], [y, x], [x, y], [y, x]].map(([fa, en]) => product('Crossed', { slug: { fa, en } })))
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'conflict' })
    }
  })

  it('made from odd text still lead to their page', async () => {
    for (const title of ['Caf\u0065\u200D\u0301', '👩‍👩‍👧', 'İstanbul', `${'x'.repeat(79)}𝒜𝒜`]) {
      const { slug } = await product(title, { status: 'active' })
      expect(await visit(slug.en!), title).toMatchObject({ type: 'product', product: { slug: slug.en } })
    }
    await expect(product('Cut \uD83D')).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(product('NUL \0')).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('of a product that was never public are free again', async () => {
    const draft = await product('Working title')
    await run(updateProduct, { product: draft.ref, title: { en: 'Final' }, slug: { en: 'final' } }, EDITOR)
    expect((await product('Working title')).slug.en).toBe('working-title')
  })

  it('work the same for categories', async () => {
    const ref = await category('Old shelf')
    await run(updateCategory, { category: ref, slug: { en: 'new-shelf' } }, EDITOR)
    expect(await run(getPublicCategory, { language: 'en', slug: 'old-shelf' }, VISITOR)).toEqual({ type: 'redirect', slug: 'new-shelf' })
  })
})

describe('bulk prices', () => {
  it('are previewed, rounded and applied to a category and below it', async () => {
    const top = await category('Sale')
    const inner = await category('Sale inner', top)
    const a = await product('Sale A', { categories: [top], variants: [{ price: 1_234_000 }] })
    const b = await product('Sale B', { categories: [inner], variants: [{ price: 500_000, compareAtPrice: 600_000 }] })
    const input = { category: top, change: { type: 'percent', value: -10 }, crossOutOldPrice: true }
    const preview = await run(previewPrices, input, EDITOR)
    expect(preview).toMatchObject({
      products: 2, variants: 2, lowered: 2, raised: 0, unchanged: 0, pricesBefore: { min: 500_000, max: 1_234_000 }, pricesAfter: { min: 450_000, max: 1_110_000 },
      changePercent: { min: -10, max: -10 },
    })
    expect(preview.examples[0]!.variants[0]!.after).toEqual({ price: 1_110_000, compareAtPrice: 1_234_000 })
    expect((await run(getProduct, { product: a.ref }, EDITOR)).variants[0]!.price).toBe(1_234_000)

    await run(changePrices, input, OWNER)
    expect((await run(getProduct, { product: a.ref }, EDITOR)).variants[0]).toMatchObject({ price: 1_110_000, compareAtPrice: 1_234_000 })
    expect((await run(getProduct, { product: b.ref }, EDITOR)).variants[0]).toMatchObject({ price: 450_000, compareAtPrice: 600_000 })
    expect((await run(listProducts, { category: top }, EDITOR)).products.map(item => item.price.from).sort()).toEqual([1_110_000, 450_000])

    await run(changePrices, { products: [b.ref], change: { type: 'amount', value: 200_000 } }, OWNER)
    expect((await run(getProduct, { product: b.ref }, EDITOR)).variants[0]).toMatchObject({ price: 650_000, compareAtPrice: null })
    await expect(run(changePrices, { products: [b.ref], change: { type: 'amount', value: -900_000 } }, OWNER)).rejects.toMatchObject({ details: { reason: 'bad_price' } })
  })

  it('never move a price the wrong way, whatever the rounding', async () => {
    for (const [price, exact, roundTo, expected] of [
      [16_000, 15_200, 10_000, 16_000], [16_000, 15_200, 1000, 15_000], [14_000, 14_700, 10_000, 14_000], [14_000, 14_700, 1000, 15_000],
      [123, 123, 100, 123], [1_234_000, 1_110_600, 10_000, 1_110_000],
    ]) expect(roundPrice(price!, exact!, roundTo!), `${price} to ${exact}`).toBe(expected)
    for (let price = 1; price < 60_000; price += 777) {
      for (const factor of [0.5, 0.95, 0.99]) expect(roundPrice(price, price * factor, 10_000)).toBeLessThanOrEqual(price)
      for (const factor of [1.01, 1.4]) expect(roundPrice(price, price * factor, 10_000)).toBeGreaterThanOrEqual(price)
    }
    const { ref } = await product('Cheap', { variants: [{ price: 16_000 }] })
    for (const change of [{ type: 'percent', value: -5 }, { type: 'amount', value: -800 }, { type: 'percent', value: 0 }]) {
      expect(await run(previewPrices, { products: [ref], change }, EDITOR)).toMatchObject({ raised: 0, lowered: 0, unchanged: 1 })
      await expect(run(changePrices, { products: [ref], change }, OWNER)).rejects.toMatchObject({ details: { reason: 'nothing_changes' } })
    }
    expect(await run(changePrices, { products: [ref], change: { type: 'percent', value: -5 }, roundTo: 100 }, OWNER)).toMatchObject({ lowered: 1, pricesAfter: { min: 15_200 } })
  })

  it('show what stands out among many products', async () => {
    const shelf = await category('Many')
    for (let index = 0; index < 34; index++) await product(`Many ${index}`, { categories: [shelf], variants: [{ price: index === 33 ? 30_000 : 1_000_000 }] })
    const preview = await run(previewPrices, { category: shelf, change: { type: 'amount', value: -20_000 } }, EDITOR)
    expect(preview).toMatchObject({ products: 34, lowered: 34, changePercent: { min: -66.7, max: -2 } })
    expect(preview.examples).toHaveLength(30)
    expect(preview.examples[0]!.title).toEqual({ en: 'Many 33' })
  })
})

describe('permissions', () => {
  it('keep visitors and connections without the scope out, and ask for approval of deletion and bulk prices', async () => {
    const { ref } = await product('Guarded')
    const staffOnly = catalogOperations.filter(operation => operation.permission !== 'public')
    expect(staffOnly.length).toBeGreaterThan(15)
    for (const operation of staffOnly) {
      await expect(run(operation as never, {}, VISITOR), operation.name).rejects.toMatchObject({ code: 'unauthenticated' })
    }
    const agent = mcpActor(new Set(['catalog.read', 'catalog.write']))
    await expect(run(updateProduct, { product: ref, title: { en: 'x' } }, mcpActor(new Set(['catalog.read'])))).rejects.toMatchObject({ code: 'forbidden' })
    expect(await run(updateProduct, { product: ref, title: { en: 'By agent' } }, agent)).toMatchObject({ title: { en: 'By agent' } })
    expect(catalogOperations.filter(operation => operation.risk === 'approval').map(operation => operation.name).sort())
      .toEqual(['catalog.change-prices', 'catalog.delete-category', 'catalog.delete-product', 'catalog.delete-variant'])
    await expect(run(deleteProduct, { product: ref }, agent)).rejects.toMatchObject({ code: 'approval_required' })
    expect(await run(deleteProduct, { product: ref }, OWNER)).toEqual({ deleted: ref })
    await expect(run(getProduct, { product: ref }, OWNER)).rejects.toMatchObject({ code: 'not_found' })
  })
})
