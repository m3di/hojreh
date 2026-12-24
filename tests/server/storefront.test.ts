import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { VISITOR } from '../../server/operations/actor'
import { createCategory, updateCategory } from '../../server/operations/catalog/categories'
import { loadDemo } from '../../server/operations/catalog/demo'
import { createProduct, deleteProduct, listProducts, updateProduct } from '../../server/operations/catalog/products'
import { adjustStock } from '../../server/operations/catalog/stock'
import { getPublicCategories, getPublicCategory, getPublicProduct, listPublicProducts } from '../../server/operations/catalog/storefront'
import { updateVariants } from '../../server/operations/catalog/variants'
import type { RunOperation } from '../../server/operations/runner'
import { updateSettings } from '../../server/operations/settings'
import { EDITOR, mcpActor, MANAGER, testDatabase } from '../support/database'
import { storedFiles } from '../support/uploads'

vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)

let pool: pg.Pool
let run: RunOperation
beforeAll(async () => { ({ pool, run } = await testDatabase()) })
afterAll(() => pool.end())

const category = async (en: string, more: object = {}) => (await run(createCategory, { name: { en }, ...more }, EDITOR)).ref
const product = (en: string, more: object = {}) =>
  run(createProduct, { title: { en }, status: 'active', variants: [{ price: 1000, stock: 10 }], ...more }, EDITOR)
const list = (input: object = {}) => run(listPublicProducts, { language: 'en', ...input }, VISITOR)
const titles = async (input: object = {}) => (await list(input)).list.products.map(item => item.title)
const page = (slug: string, input: object = {}) => run(getPublicCategory, { language: 'en', slug, ...input }, VISITOR)

const color = (...keys: string[]) => ({ key: 'color', name: { en: 'Color', fa: 'رنگ' }, values: keys.map(key => ({ key, label: { en: key }, swatch: '#112233' })) })
const size = (...keys: string[]) => ({ key: 'size', name: { en: 'Size' }, values: keys.map(key => ({ key, label: { en: key } })) })

describe('what visitors see', () => {
  it('leaves out drafts, archived products and everything below a hidden category', async () => {
    const top = await category('Garden')
    const hidden = await category('Secret', { parent: top, visible: false })
    const below = await category('Below secret', { parent: hidden })
    const active = await product('Spade', { categories: [top, below] })
    await product('Hidden rake', { categories: [below] })
    const draft = await product('Draft hoe', { categories: [top], status: 'draft' })
    const archived = await product('Archived hose', { categories: [top], status: 'archived' })

    const { categories } = await run(getPublicCategories, { language: 'en' }, VISITOR)
    expect(categories.find(item => item.ref === top)!.children).toEqual([])
    const garden = await page('garden')
    expect(garden).toMatchObject({ type: 'category', list: { total: 1, products: [{ title: 'Spade' }] }, category: { children: [] } })
    for (const slug of ['secret', 'below-secret']) await expect(page(slug)).rejects.toMatchObject({ code: 'not_found' })
    await expect(list({ category: below })).rejects.toMatchObject({ code: 'not_found' })
    for (const slug of ['draft-hoe', 'archived-hose']) {
      await expect(run(getPublicProduct, { language: 'en', slug }, VISITOR)).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await titles({ query: 'hoe' })).toEqual([])
    expect(await titles({ products: [draft.ref, active.ref, archived.ref] })).toEqual(['Spade'])
    const shown = await run(getPublicProduct, { language: 'en', product: active.ref }, VISITOR)
    expect(shown).toMatchObject({ product: { categories: [{ ref: top }], path: [{ ref: top }] } })
    expect(JSON.stringify([garden, shown, categories])).not.toMatch(/secret/i)

    // An old address of something hidden must not give the new one away.
    await run(updateCategory, { category: hidden, slug: { en: 'secret-two' } }, EDITOR)
    await expect(page('secret')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('shows whether something is left, but never how many or what is not for sale', async () => {
    const { ref, variants } = await product('Levels', {
      options: [size('s', 'm', 'l')], variants: [{ price: 5, options: { size: 's' }, stock: 57 }, { price: 6, options: { size: 'm' }, stock: 2 }, { price: 1, options: { size: 'l' } }],
    })
    const read = () => run(getPublicProduct, { language: 'en', product: ref }, VISITOR)
    const first = await read()
    expect(first).toMatchObject({ product: { availability: 'in-stock', variants: [{ availability: 'in-stock' }, { availability: 'low' }, { availability: 'out' }] } })
    expect(JSON.stringify(first)).not.toMatch(/57|"stock"|"sellable"/)
    await run(updateVariants, { product: ref, variants: [{ variant: variants[2]!.ref, active: false }] }, EDITOR)
    expect(await read()).toMatchObject({ product: { price: { from: { amount: 5, currency: 'IRR' }, to: { amount: 6 } }, options: [{ values: [{ key: 's' }, { key: 'm' }] }] } })
    await run(adjustStock, { items: [{ variant: variants[0]!.ref, change: -57 }, { variant: variants[1]!.ref, change: -2 }], reason: 'lost' }, EDITOR)
    expect(await read()).toMatchObject({ product: { availability: 'out' } })
  })

  it('falls back to the default language, and refuses a language that is off', async () => {
    const { ref } = await product('x', { title: { fa: 'گلدان' } })
    expect(await run(getPublicProduct, { language: 'en', product: ref }, VISITOR)).toMatchObject({ product: { title: 'گلدان', slugs: { fa: 'گلدان', en: 'گلدان' } } })
    expect(await run(getPublicProduct, { language: 'en', slug: 'گلدان' }, VISITOR)).toMatchObject({ type: 'product' })
    await run(updateSettings, { patch: { languages: { enabled: ['fa'] } } }, MANAGER)
    await expect(list()).rejects.toMatchObject({ code: 'not_found' })
    await run(updateSettings, { patch: { languages: { enabled: ['fa', 'en'] } } }, MANAGER)
  })
})

describe('filters', () => {
  it('look for one variant that fits everything, also in subcategories', async () => {
    const clothes = await category('Clothes')
    const shirts = await category('Shirts', { parent: clothes })
    const variant = (color: string, size: string, price: number, stock: number) => ({ options: { color, size }, price, stock })
    await product('Shirt', { categories: [shirts], options: [color('red', 'blue'), size('m', 'l')], variants: [variant('red', 'm', 100, 0), variant('blue', 'm', 200, 5), variant('red', 'l', 300, 5)] })
    await product('Hat', { categories: [clothes], options: [color('red')], variants: [{ options: { color: 'red' }, price: 50, stock: 1 }] })

    const found = async (input: object) => {
      const result = await page('clothes', { sort: 'price-asc', ...input })
      return result.type === 'category' ? result.list.products.map(item => item.title) : result
    }
    expect(await found({})).toEqual(['Hat', 'Shirt'])
    expect(await found({ options: { color: ['red'] } })).toEqual(['Hat', 'Shirt'])
    expect(await found({ options: { color: ['red'], size: ['m'] } })).toEqual(['Shirt'])
    // Red in M is sold out, although other variants are not.
    expect(await found({ options: { color: ['red'], size: ['m'] }, available: true })).toEqual([])
    expect(await found({ options: { color: ['blue', 'red'] }, minPrice: 150, maxPrice: 250 })).toEqual(['Shirt'])
    expect(await found({ options: { color: ['red'] }, minPrice: 150, maxPrice: 250 })).toEqual([])

    const result = await page('clothes')
    expect(result).toMatchObject({ facets: {
      price: { min: { amount: 50 }, max: { amount: 300 } },
      options: [
        { key: 'color', name: 'Color', values: [{ key: 'red', products: 2, swatch: '#112233' }, { key: 'blue', products: 1 }] },
        { key: 'size', values: [{ key: 'm', products: 1 }, { key: 'l', products: 1 }] },
      ],
    } })
  })
})

describe('search', () => {
  it('treats letter forms, half-spaces, digits and marks as equal', async () => {
    await product('x', { title: { fa: 'کیف چرمی مدل ۱۲' }, variants: [{ price: 1, sku: 'KF-450' }] })
    await product('x', { title: { fa: 'نیم‌بوت زمستانی' } })
    await product('x', { title: { fa: 'كفش نيم بوت بهاره' } })
    for (const query of ['كيف چرمي', 'کیف چرمی 12', 'مدل ١٢', 'چرم', 'kf450', 'KF-۴۵۰', 'کِیف']) {
      expect(await titles({ query, language: 'fa' }), query).toEqual(['کیف چرمی مدل ۱۲'])
    }
    for (const query of ['نیم‌بوت', 'نیم بوت', 'نیمبوت', 'نيم بوت']) {
      expect((await titles({ query, language: 'fa' })).sort(), query).toEqual(['نیم‌بوت زمستانی', 'كفش نيم بوت بهاره'].sort())
    }
  })

  it('puts a match in the title first, and survives odd input', async () => {
    await product('Ordinary thing', { shortText: { en: 'Goes with a teapot' } })
    await product('Teapot')
    expect(await titles({ query: 'teapot' })).toEqual(['Teapot', 'Ordinary thing'])
    for (const query of ['\'); drop table products; --', 'a:*|b & !', '\\', '\'\'', '(((', '%_%']) {
      await expect(list({ query }), query).resolves.toMatchObject({ facets: null })
    }
    expect(await list({ query: '؟!', withFacets: true })).toEqual({ list: { products: [], total: 0, next: null }, facets: { price: null, options: [] } })
  })
})

describe('variants that are not on sale', () => {
  it('are not found, priced or listed for visitors, only for staff', async () => {
    const { ref, variants } = await product('Quilt', {
      options: [{ key: 'color', name: { en: 'Color' }, values: [{ key: 'teal', label: { en: 'Tealish' } }, { key: 'plum', label: { en: 'Plumlike' } }] }],
      variants: [{ price: 900, options: { color: 'teal' }, sku: 'QLT-T' }, { price: 123, options: { color: 'plum' }, sku: 'QLT-SECRET', active: false }],
    })
    expect(await titles({ query: 'tealish' })).toEqual(['Quilt'])
    for (const query of ['plumlike', 'qlt-secret', 'qltsecret', 'quilt plumlike']) expect(await titles({ query }), query).toEqual([])
    expect((await run(listProducts, { query: 'qlt-secret' }, EDITOR)).products.map(item => item.ref)).toEqual([ref])

    await run(updateVariants, { product: ref, variants: [{ variant: variants[0]!.ref, active: false }] }, EDITOR)
    const alone = await run(getPublicProduct, { language: 'en', product: ref }, VISITOR)
    expect(alone).toMatchObject({ type: 'product', product: { price: null, availability: 'out', variants: [] } })
    expect(JSON.stringify(alone)).not.toMatch(/900|123|QLT/)
    for (const input of [{ query: 'quilt' }, { products: [ref] }, { query: 'quilt', sort: 'price-asc' }]) expect((await list(input)).list.total).toBe(0)
    await run(updateVariants, { product: ref, variants: [{ variant: variants[1]!.ref, active: true }] }, EDITOR)
    expect(await titles({ query: 'plumlike' })).toEqual(['Quilt'])
  })
})

describe('paging', () => {
  it('gives every product once in every order, also when others appear and go meanwhile', async () => {
    const ref = await category('Pages')
    const made = []
    // Equal prices and publishing times, so that only the id decides.
    for (let index = 0; index < 23; index++) made.push(await product(`Paged item ${index}`, { categories: [ref], variants: [{ price: 100 * (index % 4), stock: 1 }] }))
    for (const sort of ['newest', 'price-asc', 'price-desc', 'relevance']) {
      const input = { category: ref, sort, limit: 5, ...sort === 'relevance' ? { query: 'paged' } : {} }
      const seen: string[] = []
      let cursor: string | null | undefined
      let visits = 0
      do {
        const { list: part } = await list({ ...input, cursor: cursor ?? undefined })
        seen.push(...part.products.map(item => item.ref))
        cursor = part.next
        if (++visits === 2) await product(`Paged newcomer ${sort}`, { categories: [ref], variants: [{ price: 0 }] })
      } while (cursor)
      expect(new Set(seen).size, sort).toBe(seen.length)
      expect(made.filter(item => !seen.includes(item.ref)), sort).toEqual([])
    }
  })

  it('refuses a cursor that is damaged or from another order', async () => {
    const { list: { next } } = await list({ limit: 1 })
    const forge = (sort: string, value: unknown, id: unknown = 1) => ({ sort, cursor: Buffer.from(JSON.stringify([sort, value, id])).toString('base64url'), ...sort === 'relevance' ? { query: 'a' } : {} })
    const forged = [
      ...['1; drop table', '9999-99-99 99:99:99+00', '-1', '1e5', '99999999999999999', 'infinity', ''].map(value => forge('newest', value)),
      ...['9e-999', '1e-400', 'NaN', '-1', '9e99', '1e-99'].map(value => forge('relevance', value)),
      ...['9999999999999999', '1.5', 'x'].map(value => forge('price-asc', value)),
      forge('newest', '1', 2 ** 31), forge('newest', '1', 0), forge('newest', 1),
    ]
    // The largest values that are allowed must work in the database.
    for (const input of [forge('newest', '9999999999999999'), forge('newest', '0'), forge('price-desc', '999999999999999'), forge('relevance', '1e-45'), forge('relevance', '0')]) {
      await expect(list(input), JSON.stringify(input)).resolves.toBeDefined()
    }
    for (const input of [{ cursor: next, sort: 'price-asc' }, { cursor: 'xx' }, ...forged]) {
      await expect(list(input), JSON.stringify(input)).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'bad_cursor' } })
    }
  })

  it('needs no more queries for many products than for one', async () => {
    const queries = async (limit: number) => {
      const client = vi.spyOn((await import('pg')).default.Client.prototype, 'query')
      await list({ limit })
      const count = client.mock.calls.length
      client.mockRestore()
      return count
    }
    const one = await queries(1)
    expect(one).toBeLessThanOrEqual(9)
    expect(await queries(40)).toBe(one)
  })
})

describe('sample data', () => {
  it('is refused by a shop with a product before drawing anything, and leaves no files', async () => {
    const before = storedFiles()
    const draw = vi.spyOn(await import('../../server/operations/media/sharp'), 'loadSharp')
    await expect(run(loadDemo, {}, EDITOR)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'not_empty' } })
    expect(storedFiles()).toEqual(before)
    expect(draw).not.toHaveBeenCalled()
  })

  it('fills an empty shop once, also when asked twice at the same time', async () => {
    const fresh = await testDatabase()
    const agent = mcpActor(new Set(['catalog.write']))
    const results = await Promise.allSettled([fresh.run(loadDemo, {}, agent), fresh.run(loadDemo, {}, agent)])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    const { list: { products, total } } = await fresh.run(listPublicProducts, { language: 'fa' }, VISITOR)
    expect(total).toBe(9)
    for (const item of products) expect(item.image!.sources.length, item.title).toBeGreaterThan(1)
    const { categories } = await fresh.run(getPublicCategories, { language: 'fa' }, VISITOR)
    expect(categories.map(item => item.name)).toEqual(['لوازم خانه', 'نوشت‌افزار'])
    await fresh.pool.end()
  })
})

it('keeps a product out of the shop again after it returns to draft', async () => {
  const { ref } = await product('Withdrawn')
  await run(updateProduct, { product: ref, status: 'draft' }, EDITOR)
  expect(await titles({ query: 'withdrawn' })).toEqual([])
})

it('gives staff a whole list while products are being deleted', async () => {
  for (let round = 0; round < 5; round++) {
    const doomed = await Promise.all(Array.from({ length: 6 }, (_, index) => product(`Doomed ${round} ${index}`)))
    await Promise.all([
      ...doomed.map(({ ref }) => run(deleteProduct, { product: ref }, EDITOR)),
      ...Array.from({ length: 12 }, () => run(listProducts, { limit: 100 }, EDITOR)),
    ])
  }
})
