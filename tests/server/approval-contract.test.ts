import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toReference } from '../../shared/references'
import { media, staff, unknownPayments } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { staffIdOf } from '../../server/operations/actor'
import { canNeedApproval } from '../../server/operations/define'
import type { AuditEntry, OperationContext } from '../../server/operations/define'
import { comparable } from '../../server/operations/mcp/comparable'
import { createRunner } from '../../server/operations/runner'
import { redact } from '../../server/security/redact'
import { isAt } from '../../shared/chosen-names'
import { OWNER, testDatabase } from '../support/database'
import { HOSTILE_NAMES, hostileProduct, placeSample, sampleOrder, samplePage, sampleProducts } from '../support/samples'
import type { Run } from '../support/samples'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => {
  database = await testDatabase()
  await database.db.insert(staff).values({ id: staffIdOf(OWNER)!, name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' })
})
afterAll(() => database.pool.end())

/** Cases run more than once in one database. */
const unique = () => `x${randomBytes(6).toString('hex')}`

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
    await run('pages.update', { page: ref, title: { en: 'Delivery' }, slug: { en: unique() } })
    return { page: ref }
  },
  'pages.unpublish': async (run) => {
    const { ref } = await samplePage(run)
    await run('pages.publish', { page: ref })
    return { page: ref }
  },
  'pages.delete': async run => ({ page: (await samplePage(run)).ref }),
  'catalog.change-prices': async (run) => {
    const { ref } = await hostileProduct(run)
    return { products: [ref], change: { type: 'percent', value: -12.5 }, roundTo: 1000, crossOutOldPrice: true }
  },
  'catalog.delete-category': async (run) => {
    // Added in another order than their numbers.
    const [first, second, third] = await sampleProducts(run)
    const { ref } = await run('catalog.create-category', { name: { en: 'Clearance' } }) as { ref: string }
    for (const product of [third, first, second]) await run('catalog.update-product', { product: product.ref, categories: [ref] })
    return { category: ref }
  },
  'catalog.delete-product': async run => ({ product: (await hostileProduct(run)).ref }),
  'catalog.delete-variant': async (run) => {
    const { ref, small } = await hostileProduct(run)
    return { product: ref, variant: small }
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
    const [row] = await database.db.insert(unknownPayments).values({ driver: 'zarinpal', reference: unique(), amount: 5000 }).returning()
    return { id: row!.id, note: 'Paid at the old shop' }
  },
  'orders.record-refund': async (run) => {
    const order = await sampleOrder(run, 'manual-transfer')
    await run('orders.confirm-transfer', { order })
    await run('orders.cancel', { order })
    return { order, amount: 2000, refundedBefore: 0, reference: 'R-1', note: 'Sent to the card' }
  },
  'discounts.delete': async run => ({ discount: (await run('discounts.create', { code: unique(), kind: 'percent', value: 10 }) as { ref: string }).ref }),
  'media.delete': async () => {
    const [row] = await database.db.insert(media).values({ kind: 'image', width: 10, height: 10, files: [], name: 'spare' }).returning()
    return { media: toReference('M', row!.id) }
  },
}

/** Everything in the database, as text. */
async function contents(db: OperationContext['db']): Promise<string> {
  const { rows } = await db.execute<{ name: string }>('select tablename as name from pg_tables where schemaname = \'public\' order by 1')
  const tables = []
  for (const { name } of rows) tables.push([name, (await db.execute(`select to_jsonb(t) as row from "${name}" t order by to_jsonb(t)::text`)).rows])
  return JSON.stringify(tables)
}

/** The same for operations that need approval only when their effect is large. */
const SOMETIMES: Record<string, (run: Run) => Promise<unknown>> = {
  'catalog.set-variants': async (run) => {
    const { ref, options, chosen, small, full } = await hostileProduct(run)
    const added = options.map((option, index) => index ? option : { ...option, values: [...option.values, { key: 'half', label: { en: 'Half' } }] })
    return {
      product: ref, options: added, variants: [
        { variant: small, price: 1_000_000, options: chosen('full') }, { variant: full, price: 20_000_000, options: chosen('small') },
        { price: 10, stock: 3, options: { ...chosen('small'), stock: 'half' } },
      ],
    }
  },
  'catalog.update-variants': async (run) => {
    const { ref, small } = await hostileProduct(run)
    return { product: ref, variants: [{ variant: small, price: 10 }] }
  },
  'catalog.update-product': async (run) => {
    const { ref } = await hostileProduct(run)
    await run('catalog.update-product', { product: ref, status: 'draft' })
    return { product: ref, status: 'active' }
  },
  'discounts.create': async () => ({ code: 'EVERYTHING', kind: 'percent', value: 100, totalLimit: 3 }),
  'discounts.update': async run => ({ discount: (await run('discounts.create', { code: 'LATER', kind: 'percent', value: 100, active: false }) as { ref: string }).ref, active: true }),
}

type Json = null | string | number | boolean | Json[] | { [key: string]: Json }
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json

/** Every copy of a value in which one text, number or boolean is another, with the place where it is. */
function changedOnce(value: Json, path: string[] = []): { path: string[], value: Json }[] {
  if (typeof value !== 'object') return [{ path, value: typeof value === 'number' ? value + 1 : typeof value === 'boolean' ? !value : `${value}x` }]
  if (value === null) return []
  return Object.entries(value).flatMap(([key, item]) => changedOnce(item, [...path, key]).map(changed => ({
    path: changed.path, value: (Array.isArray(value) ? value.with(Number(key), changed.value) : { ...value, [key]: changed.value }) as Json,
  })))
}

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
        db: tx, actor: OWNER, now: new Date(), audit() {}, markSecret() {}, afterCommit() {}, afterRollback() {},
      } satisfies Record<Exclude<keyof OperationContext, 'askedBy'>, unknown> & { afterRollback(): void }
      const before = await contents(tx)
      const reviewed = await operation.review!(ctx, operation.input.parse(input))
      expect(await contents(tx) === before, 'the review changed a row').toBe(true)
      expect(reviewed.length).toBeGreaterThan(0)
      let done: AuditEntry[] = []
      await createRunner(tx, { outer: ctx, check: entries => void (done = entries) })(operation, input, OWNER)
      expect(comparable(operation, done)).toEqual(comparable(operation, reviewed))
      expect(await contents(tx) === before, 'the operation changed something').toBe(false)
      throw new Undo()
    })).rejects.toBeInstanceOf(Undo)
  }, 60_000)

  const all = registry.all().filter(canNeedApproval)
  it('are covered here too when it depends on the effect', () => {
    expect(all.filter(({ risk }) => risk === 'direct').map(operation => operation.name).sort()).toEqual(Object.keys(SOMETIMES).sort())
  })

  it.each(all.map(operation => [operation.name, operation] as const))('%s: any difference in what was shown makes a request stale, except in the places it names', async (name, operation) => {
    const { db, run } = database
    const input = await (CASES[name] ?? SOMETIMES[name])!((other, value) => run(registry.get(other)!, value, OWNER))
    let entries: AuditEntry[] = []
    class Undo extends Error {}
    await db.transaction(async (tx) => {
      const ctx = { db: tx, actor: OWNER, now: new Date(), audit() {}, markSecret() {}, afterCommit() {}, afterRollback() {} }
      await createRunner(tx, { outer: ctx, check: done => void (entries = done) })(operation, input, OWNER)
      throw new Undo()
    }).catch((error) => {
      if (!(error instanceof Undo)) throw error
    })
    const shown = comparable(operation, entries)
    const free = [...operation.volatile ?? [], ...operation.newReferences ?? []]
    entries.forEach((entry, index) => {
      for (const side of ['before', 'after'] as const) {
        for (const { path, value } of changedOnce(asJson(entry[side] ?? null))) {
          const isSame = comparable(operation, entries.with(index, { ...entry, [side]: value })) === shown
          if (isSame) expect(free.some(place => isAt(path, place)), `${side}.${path.join('.')}`).toBe(true)
        }
      }
      // What somebody chose is shown to whoever approves, whatever it is called.
      const redacted = redact(asJson(entry.after ?? entry.before)) as { variants?: { options?: object }[] }
      if (name.startsWith('catalog.') && Array.isArray(redacted.variants)) expect(JSON.stringify(redacted)).not.toContain('[redacted]')
    })
    for (const place of free) for (const chosen of HOSTILE_NAMES) expect(isAt(['variants', '0', 'options', chosen], place)).toBe(false)
  }, 60_000)
})
