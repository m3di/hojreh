import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { registry } from '../../server/operations'
import type { Actor } from '../../server/operations/actor'
import { approve, getApproval, requestApproval } from '../../server/operations/mcp/approvals'
import { createAccessToken } from '../../server/operations/mcp/connections'
import { readConnection } from '../../server/auth/connections'
import { createSecretBox } from '../../server/security/secret-box'
import { staff } from '../../server/db/schema'
import { testDatabase } from '../support/database'

const box = createSecretBox(Buffer.alloc(32, 7))
const uploadsDir = mkdtempSync(join(tmpdir(), 'hojreh-approvals-'))
vi.mock('../../server/runtime', async original => ({ ...await original<object>(), getSecretBox: () => box, getConfig: () => ({ url: 'https://shop.example', uploadsDir }) }))
const database = await testDatabase()
afterAll(async () => {
  await database.pool.end()
  rmSync(uploadsDir, { recursive: true, force: true })
})
const [row] = await database.db.insert(staff).values({ name: 'Sam', email: 's@example.com', role: 'owner', passwordHash: 'x' }).returning()
const owner = { type: 'staff', staffId: row!.id, name: 'Sam', role: 'owner' } as Actor
const op = (name: string, input: unknown, actor = owner) => database.run(registry.get(name)!, input, actor) as Promise<{ products: { ref: string }[] }>
const { token } = await database.run(createAccessToken, { name: 'x', scopes: ['catalog.write', 'catalog.read', 'media.write'] as never }, owner)
const agent = (await readConnection(database.db, token, 'https://shop.example/mcp'))!
const ask = (operation: string, input: unknown) => database.run(requestApproval, { operation, input }, agent)
await op('catalog.load-demo', {})
const { products } = await op('catalog.list-products', {})
const refs = products.map(product => product.ref)
const { rows: [free] } = await database.pool.query('select c.id from categories c where not exists (select 1 from categories x where x.parent_id = c.id) limit 1')
const { rows: [many] } = await database.pool.query('select product_id p, min(id) v from variants group by 1 having count(*) > 1 order by 1 limit 1')
await database.pool.query('insert into media (kind, width, height, files) values (\'image\', 10, 10, \'[]\')')
const { rows: [item] } = await database.pool.query('select max(id) id from media')

it.each([
  ['catalog.delete-variant', { product: `P-${many.p}`, variant: `V-${many.v}` }, () => database.db.execute(sql`update variants set price = price + 10 where id = ${many.v}`)],
  ['catalog.change-prices', { products: refs.slice(0, 2), change: { type: 'percent', value: 10 } }, () => database.db.execute(sql`update variants set price = price + 10000`)],
  ['catalog.delete-category', { category: `C-${free.id}` }, () => database.db.execute(sql`update categories set visible = not visible where id = ${free.id}`)],
  ['media.delete', { media: `M-${item.id}` }, () => database.db.execute(sql`update media set name = 'new' where id = ${item.id}`)],
  ['catalog.delete-product', { product: refs[2] }, () => database.db.execute(sql`update products set status = 'archived' where id = ${Number(refs[2]!.slice(2))}`)],
] as const)('%s waits, goes stale, then runs', async (name, input, change) => {
  const counts = async () => (await database.pool.query('select (select count(*) from products) p, (select sum(price) from variants) v, (select count(*) from categories) c, (select count(*) from media) m')).rows[0]
  const before = await counts()
  const first = await ask(name, input)
  expect(await counts()).toEqual(before)
  await change()
  expect(await database.run(approve, { reference: first.reference }, owner)).toMatchObject({ status: 'stale' })
  const changed = await counts()
  const { reference } = await ask(name, input)
  const shown = await database.run(getApproval, { reference }, owner) as { changes: unknown[] }
  expect(shown.changes.length).toBeGreaterThan(0)
  expect(await database.run(approve, { reference }, owner)).toMatchObject({ status: 'approved', error: null })
  expect(await counts()).not.toEqual(changed)
})

/** A sale: through the operation that also writes the stock history. */
const sell = (variant: string) => op('catalog.adjust-stock', { items: [{ variant, change: -1 }], reason: 'correction' })

it('shows the stock of now, and a sale does not make a deletion stale', async () => {
  const { rows: [sold] } = await database.pool.query('select v.product_id p, v.id v, (select sum(stock)::int from variants x where x.product_id = v.product_id) total from variants v where stock > 1 and (select count(*) from variants x where x.product_id = v.product_id) > 1 order by v.id desc limit 1')
  for (const [name, input] of [['catalog.delete-variant', { product: `P-${sold.p}`, variant: `V-${sold.v}` }], ['catalog.delete-product', { product: `P-${sold.p}` }]] as const) {
    const { reference } = await ask(name, input)
    if (name === 'catalog.delete-variant') await sell(`V-${sold.v}`)
    else await database.pool.query('update variants set stock = stock + 7 where product_id = $1', [sold.p])
    const { rows: [now] } = await database.pool.query(name === 'catalog.delete-variant' ? 'select stock from variants where id = $1' : 'select sum(stock)::int stock from variants where product_id = $1', [name === 'catalog.delete-variant' ? sold.v : sold.p])
    expect(await database.run(getApproval, { reference }, owner)).toMatchObject({ summary: [{ name: 'stock', value: now.stock }], titles: { [`P-${sold.p}`]: expect.any(Object) } })
    expect(await database.run(approve, { reference }, owner)).toMatchObject({ status: 'approved', error: null })
  }
})

it('sums up a price change', async () => {
  const { products: listed } = await op('catalog.list-products', {})
  const { reference } = await ask('catalog.change-prices', { products: listed.map(product => product.ref), change: { type: 'percent', value: 10 } })
  const { rows: [price] } = await database.pool.query('select count(*)::int variants from variants')
  const shown = await database.run(getApproval, { reference }, owner) as { titles: object, summary: { name: string, value: number }[] }
  expect(shown.summary).toMatchObject([
    { name: 'products', value: listed.length }, { name: 'variants', value: price.variants }, { name: 'change', value: 10, kind: 'percent' }, { name: 'lowest', kind: 'money' }, { name: 'highest', kind: 'money' },
  ])
  expect(shown.summary[3]!.value).toBeLessThan(shown.summary[4]!.value)
  expect(Object.keys(shown.titles)).toHaveLength(listed.length)
})

it('refuses a section that names media which do not exist', async () => {
  await expect(op('theme.add-section', { page: 'home', type: 'rich-text', settings: { heading: { en: 'M-999999' } } })).rejects.toMatchObject({ code: 'not_found' })
})
