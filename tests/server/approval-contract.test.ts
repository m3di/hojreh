import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toReference } from '../../shared/references'
import { media, products, staff, unknownPayments } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { staffIdOf } from '../../server/operations/actor'
import type { AuditEntry, OperationContext } from '../../server/operations/define'
import { createRunner } from '../../server/operations/runner'
import { OWNER, testDatabase } from '../support/database'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => {
  database = await testDatabase()
  await database.db.insert(staff).values({ id: staffIdOf(OWNER)!, name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' })
})
afterAll(() => database.pool.end())

type Run = (name: string, input: unknown) => Promise<unknown>

/**
 * One case for every operation that needs approval: prepares the shop and returns the input to try. Use every
 * optional input that has an effect.
 */
const CASES: Record<string, (run: Run) => Promise<unknown>> = {
  'theme.publish': async (run) => {
    await run('theme.set-header', { height: 'compact' })
    return { note: 'Winter' }
  },
  'pages.publish': async (run) => {
    const { ref } = await samplePage(run)
    await run('pages.publish', { page: ref })
    await run('pages.update', { page: ref, title: { en: 'Delivery' }, slug: { en: 'delivery' } })
    return { page: ref }
  },
  'pages.unpublish': async (run) => {
    const { ref } = await samplePage(run)
    await run('pages.publish', { page: ref })
    return { page: ref }
  },
  'pages.delete': async run => ({ page: (await samplePage(run)).ref }),
  'catalog.change-prices': async (run) => {
    const [{ ref }] = await sampleProducts(run)
    return { products: [ref], change: { type: 'percent', value: -12.5 }, roundTo: 1000, crossOutOldPrice: true }
  },
  'catalog.delete-category': async (run) => {
    // Added in another order than their numbers.
    const [first, second, third] = await sampleProducts(run)
    const { ref } = await run('catalog.create-category', { name: { en: 'Clearance' } }) as { ref: string }
    for (const product of [third, first, second]) await run('catalog.update-product', { product: product.ref, categories: [ref] })
    return { category: ref }
  },
  'catalog.delete-product': async run => ({ product: (await sampleProducts(run))[0].ref }),
  'catalog.delete-variant': async (run) => {
    for (const { ref } of await sampleProducts(run)) {
      const { variants } = await run('catalog.get-product', { product: ref }) as { variants: { ref: string }[] }
      if (variants.length > 1) return { product: ref, variant: variants[1]!.ref }
    }
    throw new Error('No sample product has two variants')
  },
  'orders.confirm-transfer': async run => ({ order: await sampleOrder(run, 'manual-transfer') }),
  'orders.cancel': async (run) => {
    const order = await sampleOrder(run, 'manual-transfer')
    await run('orders.confirm-transfer', { order })
    return { order, restock: true, note: 'Sample asked for it' }
  },
  'orders.collect-cash': async run => ({ order: await sampleOrder(run, 'cash-on-delivery') }),
  'orders.clear-attention': async (run) => {
    const { number, key } = await placeSample(run, 'manual-transfer')
    await run('orders.cancel', { order: number })
    await run('orders.send-transfer-reference', { number, key, reference: 'REF-12345' })
    return { order: number, attention: 'transfer-check', resolution: 'agreed-with-customer', note: 'Gets another cup' }
  },
  'payments.close-unknown': async () => {
    const [row] = await database.db.insert(unknownPayments).values({ driver: 'zarinpal', reference: 'A0000000001', amount: 5000 }).returning()
    return { id: row!.id, note: 'Paid at the old shop' }
  },
  'orders.record-refund': async (run) => {
    const order = await sampleOrder(run, 'manual-transfer')
    await run('orders.confirm-transfer', { order })
    await run('orders.cancel', { order })
    return { order, amount: 2000, refundedBefore: 0, reference: 'R-1', note: 'Sent to the card' }
  },
  'discounts.delete': async run => ({ discount: (await run('discounts.create', { code: 'SAMPLE', kind: 'percent', value: 10 }) as { ref: string }).ref }),
  'media.delete': async () => {
    const [row] = await database.db.insert(media).values({ kind: 'image', width: 10, height: 10, files: [], name: 'spare' }).returning()
    return { media: toReference('M', row!.id) }
  },
}

/** An order with everything that an operation could change. */
const sampleOrder = async (run: Run, payment: string) => (await placeSample(run, payment)).number

async function placeSample(run: Run, payment: string) {
  await run('drivers.configure', { kind: 'payment', id: 'manual-transfer', enabled: true, patch: { holder: 'Sample Shop', card: '6037990000000006' } })
  await run('drivers.configure', { kind: 'payment', id: 'cash-on-delivery', enabled: true })
  await run('selling.update', { patch: { delivery: [{ id: 'post', name: { en: 'Post' }, price: 0 }], limits: { openPerPhone: 0 } } })
  const { ref } = await run('catalog.create-product', { title: { en: 'Cup' }, status: 'active', variants: [{ price: 1000, stock: 5 }] }) as { ref: string }
  const { variants } = await run('catalog.get-product', { product: ref }) as { variants: { ref: string }[] }
  const { started, basket } = await run('basket.add', { basket: null, language: 'en', variant: variants[0]!.ref, quantity: 2 }) as { started: string, basket: { fingerprint: string } }
  const contact = { name: 'Sample', phone: '09120000000', country: 'IR', province: 'tehran', city: 'Tehran', address: 'Sample street 5', postalCode: '1234567891' }
  return await run('checkout.place', {
    basket: started, language: 'en', key: randomUUID(), contact, delivery: 'post', payment, expectedTotal: 2000, fingerprint: basket.fingerprint, source: null,
  }) as { number: string, key: string }
}

const samplePage = (run: Run) => run('pages.create', { title: { en: 'Shipping' }, sections: [{ type: 'rich-text', settings: { body: { en: 'By post.' } } }] }) as Promise<{ ref: string }>

type Product = { ref: string }
/** The products of the demo shop, which is loaded once. */
async function sampleProducts(run: Run) {
  if (!await database.db.$count(products)) await run('catalog.load-demo', {})
  return (await run('catalog.list-products', {}) as { products: [Product, Product, Product] }).products
}

/** Everything in the database, as text. */
async function contents(db: OperationContext['db']): Promise<string> {
  const { rows } = await db.execute<{ name: string }>('select tablename as name from pg_tables where schemaname = \'public\' order by 1')
  const tables = []
  for (const { name } of rows) tables.push([name, (await db.execute(`select to_jsonb(t) as row from "${name}" t order by to_jsonb(t)::text`)).rows])
  return JSON.stringify(tables)
}

const comparable = (entries: AuditEntry[], volatile: readonly string[] = []) =>
  JSON.parse(JSON.stringify(entries.map(({ target, before = null, after = null }) => ({ target, before, after })),
    (key, value) => volatile.includes(key) ? undefined : value))

describe('operations that need approval', () => {
  const operations = registry.all().filter(operation => operation.risk === 'approval')

  it('are all covered here', () => {
    expect(operations.map(operation => operation.name).sort()).toEqual(Object.keys(CASES).sort())
  })

  it.each(operations.map(operation => [operation.name, operation] as const))('%s does what its review says, and the review changes nothing', async (name, operation) => {
    const { db, run } = database
    const input = await CASES[name]!((other, value) => run(registry.get(other)!, value, OWNER))
    class Undo extends Error {}
    await expect(db.transaction(async (tx) => {
      const ctx = {
        db: tx, actor: OWNER, now: new Date(), audit() {}, markSecret() {}, markPersonal() {}, afterCommit() {}, afterRollback() {},
      } satisfies Record<keyof OperationContext, unknown> & { afterRollback(): void }
      const before = await contents(tx)
      const reviewed = await operation.review!(ctx, operation.input.parse(input))
      expect(await contents(tx) === before, 'the review changed a row').toBe(true)
      expect(reviewed.length).toBeGreaterThan(0)
      let done: AuditEntry[] = []
      await createRunner(tx, { outer: ctx, check: entries => void (done = entries) })(operation, input, OWNER)
      expect(comparable(done, operation.volatile)).toEqual(comparable(reviewed, operation.volatile))
      expect(await contents(tx) === before, 'the operation changed something').toBe(false)
      throw new Undo()
    })).rejects.toBeInstanceOf(Undo)
  }, 60_000)
})
