import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../server/db/client'
import { media, staff } from '../../server/db/schema'
import type { Actor } from '../../server/operations/actor'
import { createProduct, getProduct, listOptions, listStock, saveProduct, updateProduct } from '../../server/operations/catalog/products'
import { createCategory } from '../../server/operations/catalog/categories'
import { getMedia } from '../../server/operations/media'
import type { RunOperation } from '../../server/operations/runner'
import { updateSettings } from '../../server/operations/settings'
import { compareTheme, publishTheme, updateThemeDraft } from '../../server/operations/theme'
import { EDITOR, mcpActor, testDatabase } from '../support/database'

vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)

let pool: pg.Pool
let db: Database
let run: RunOperation
let owner: Actor
beforeAll(async () => {
  ({ pool, db, run } = await testDatabase())
  const [row] = await db.insert(staff).values({ name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' }).returning()
  owner = { type: 'staff', staffId: row!.id, name: 'Owner', role: 'owner' }
})
afterAll(() => pool.end())

const color = (...keys: string[]) => [{ key: 'color', name: { en: 'Color' }, values: keys.map(key => ({ key, label: { en: key } })) }]
const bag = (sku?: string) => run(createProduct, {
  title: { en: 'Bag', fa: 'کیف' }, options: color('red', 'blue'),
  variants: [{ options: { color: 'red' }, price: 1000, stock: 3, sku }, { options: { color: 'blue' }, price: 1000 }],
}, EDITOR)
const kept = ({ ref, options, price, sku, active, image }: Awaited<ReturnType<typeof bag>>['variants'][number]) => ({ variant: ref, options, price, sku, active, image })

describe('saving the whole product form', () => {
  it('changes texts and variants together, and keeps the stock of what stays', async () => {
    const product = await bag()
    const saved = await run(saveProduct, {
      product: product.ref, expectedRevision: product.revision, title: { en: 'Big bag' }, status: 'active',
      choices: {
        options: color('red', 'green'),
        variants: [{ ...kept(product.variants[0]!), price: 2000 }, { options: { color: 'green' }, price: 500, stock: 7 }],
        remove: [product.variants[1]!.ref],
      },
    }, EDITOR)
    expect(saved).toMatchObject({ title: { en: 'Big bag', fa: 'کیف' }, status: 'active', revision: product.revision + 1 })
    expect(saved.variants).toMatchObject([{ ref: product.variants[0]!.ref, price: 2000, stock: 3 }, { price: 500, stock: 7 }])
  })

  it('saves nothing at all when one part is refused', async () => {
    await bag('TAKEN')
    const product = await bag()
    const [first, second] = product.variants
    const { revision } = await run(updateProduct, { product: product.ref, status: 'active' }, EDITOR)
    const save = (variants: object[], remove: string[] = [], expectedRevision = revision) =>
      run(saveProduct, { product: product.ref, expectedRevision, title: { en: 'Other' }, choices: { options: product.options, variants, remove } } as never, EDITOR)
    await expect(save([{ ...kept(first!), sku: 'taken' }, kept(second!)])).rejects.toMatchObject({ details: { reason: 'sku_taken' } })
    await expect(save([kept(first!)])).rejects.toMatchObject({ details: { reason: 'variants_missing' } })
    await expect(save(product.variants.map(kept), [], product.revision)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_revision' } })
    expect(await run(getProduct, { product: product.ref }, EDITOR)).toMatchObject({ title: { en: 'Bag' }, revision, variants: [{ sku: null }, {}] })
  })

  it('never deletes a variant of another product', async () => {
    const [mine, other] = [await bag(), await bag()]
    await run(saveProduct, {
      product: mine.ref, expectedRevision: mine.revision,
      choices: { options: mine.options, variants: mine.variants.map(kept), remove: [other.variants[0]!.ref] },
    }, EDITOR).catch(() => {})
    expect((await run(getProduct, { product: other.ref }, EDITOR)).variants).toHaveLength(2)
  })

  it('is not for agents, who need approval to delete a variant', async () => {
    const product = await bag()
    await expect(run(saveProduct, { product: product.ref, expectedRevision: product.revision }, mcpActor(new Set(['catalog.write']))))
      .rejects.toMatchObject({ code: 'not_available' })
  })
})

describe('lists for the panel', () => {
  it('show the stock of each variant, with the filters and pages of the product list', async () => {
    const low = await run(createProduct, { title: { en: 'Zebra lamp' }, variants: [{ price: 5, stock: 1 }] }, EDITOR)
    expect((await run(listStock, { query: 'zebra' }, EDITOR)).products).toMatchObject([{ ref: low.ref, image: null, variants: [{ stock: 1 }] }])
    expect((await run(listStock, { stock: 'low' }, EDITOR)).products.map(({ ref }) => ref)).toContain(low.ref)
    const first = await run(listStock, { limit: 1 }, EDITOR)
    expect(first.total).toBeGreaterThan(1)
    expect((await run(listStock, { limit: 1, before: first.next! }, EDITOR)).products[0]!.ref).not.toBe(first.products[0]!.ref)
    await expect(run(listStock, {}, mcpActor(new Set()))).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('name every option once', async () => {
    const { options } = await run(listOptions, {}, EDITOR)
    expect(options).toMatchObject([{ key: 'color' }])
    expect(options[0]!.values.map(({ key }) => key).sort()).toEqual(['blue', 'green', 'red'])
    await expect(run(listOptions, {}, mcpActor(new Set()))).rejects.toMatchObject({ code: 'forbidden' })
  })
})

it('says what publishing would change, until it is published', async () => {
  const draft = await run(updateThemeDraft, { patch: { style: { palette: { brand: '#ffd400' } } } }, EDITOR)
  expect(await run(compareTheme, {}, EDITOR)).toMatchObject({
    revision: draft.revision, liveVersion: 0, count: 1, before: { 'style.palette.brand': '#1a6b5c' }, after: { 'style.palette.brand': '#ffd400' },
  })
  await expect(run(publishTheme, { expectedRevision: draft.revision - 1 }, owner)).rejects.toMatchObject({ details: { reason: 'stale_revision' } })
  await run(publishTheme, { expectedRevision: draft.revision }, owner)
  expect(await run(compareTheme, {}, EDITOR)).toMatchObject({ liveVersion: 1, count: 0, before: {}, after: {} })
  await expect(run(compareTheme, {}, mcpActor(new Set()))).rejects.toMatchObject({ code: 'forbidden' })
})

it('names the places where a photo is used', async () => {
  const [row] = await db.insert(media).values({ kind: 'image', name: 'photo', width: 10, height: 10, mime: 'image/webp', files: [] } as never).returning()
  const image = `M-${row!.id}` as const
  const category = await run(createCategory, { name: { en: 'Bags' }, image }, EDITOR)
  const product = await run(createProduct, { title: { en: 'Pictured' }, media: [image], variants: [{ price: 1, image }] }, EDITOR)
  const { places, usedBy } = await run(getMedia, { media: image }, EDITOR)
  expect(places.map(({ reference }) => reference)).toEqual(usedBy)
  expect(places).toEqual(expect.arrayContaining([
    { reference: category.ref, product: null, title: { en: 'Bags' } },
    { reference: product.ref, product: product.ref, title: { en: 'Pictured' } },
    { reference: product.variants[0]!.ref, product: product.ref, title: { en: 'Pictured' } },
  ]))
})

it('explains a refused setting by a reason that the panel has a text for', async () => {
  const failure = await run(updateSettings, { patch: { timeZone: 'Mars/Base' } }, owner).catch(error => error)
  expect(failure.details.issues).toEqual([expect.objectContaining({ path: expect.stringContaining('timeZone'), reason: 'unknown_time_zone' })])
  const conflict = await run(updateSettings, { patch: {}, expectedRevision: 9 }, owner).catch(error => error)
  expect(conflict.details).toMatchObject({ reason: 'stale_revision' })
})
