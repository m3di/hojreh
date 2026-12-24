import { count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { approvals, auditLog, discounts, mcpConnections, staff } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { staffIdOf } from '../../server/operations/actor'
import type { Actor } from '../../server/operations/actor'
import { compareOffers } from '../../server/operations/catalog/price-drop'
import { canNeedApproval } from '../../server/operations/define'
import { approve, getApproval, requestApproval } from '../../server/operations/mcp/approvals'
import { PERMISSIONS } from '../../shared/permissions'
import { mcpActor, OWNER, testDatabase } from '../support/database'
import { HOSTILE_NAMES, hostileProduct } from '../support/samples'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

const AGENT = mcpActor(new Set([...PERMISSIONS]))
let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => {
  database = await testDatabase()
  const staffId = staffIdOf(OWNER)!
  await database.db.insert(staff).values({ id: staffId, name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' })
  await database.db.insert(mcpConnections).values({ id: 'c1', staffId, kind: 'token', name: 'Test agent', scopes: [...PERMISSIONS], expiresAt: new Date(Date.now() + 86_400_000) })
})
afterAll(() => database.pool.end())

type Product = { ref: string, status: string, options: unknown[], variants: { ref: string, price: number }[] }
const run = (actor: Actor, name: string, input: unknown) => database.run(registry.get(name)!, input, actor) as Promise<never>
/** `asks` when an agent needs a person for it. */
const outcome = (actor: Actor, name: string, input: unknown) => run(actor, name, input).then(() => 'done', (error) => {
  if (error.code === 'approval_required') return 'asks'
  throw error
})
const ask = (operation: string, input: unknown) => database.run(requestApproval, { operation, input }, AGENT)
const get = (product: string): Promise<Product> => run(OWNER, 'catalog.get-product', { product })

async function newProduct(actor: Actor, price: number, status = 'active') {
  const { ref } = await run(actor, 'catalog.create-product', { title: { en: 'Cup' }, status, variants: [{ price, stock: 5 }] }) as Product
  const variant = (await get(ref)).variants[0]!.ref
  const cut = (by: Actor, to: number) => outcome(by, 'catalog.update-variants', { product: ref, variants: [{ variant, price: to }] })
  const setStatus = (by: Actor, next: string) => outcome(by, 'catalog.update-product', { product: ref, status: next })
  return { ref, variant, cut, setStatus, price: async () => (await get(ref)).variants[0]!.price }
}

it('is asked by these direct operations', () => {
  expect(registry.all().filter(operation => canNeedApproval(operation) && operation.risk === 'direct').map(operation => operation.name).sort())
    .toEqual(['catalog.set-variants', 'catalog.update-product', 'catalog.update-variants', 'discounts.create', 'discounts.update'])
})

describe('cutting prices', () => {
  it('asks when an agent takes off more than half, and changes nothing', async () => {
    const product = await newProduct(OWNER, 1000)
    const [before] = await database.db.select({ rows: count() }).from(auditLog)
    expect(await product.cut(AGENT, 499)).toBe('asks')
    expect(await product.price()).toBe(1000)
    expect((await database.db.select({ rows: count() }).from(auditLog))[0]).toEqual(before)
    expect(await product.cut(AGENT, 500)).toBe('done')
    expect(await product.cut(OWNER, 1)).toBe('done')
  })

  it('counts small steps as one, until a person sets the price', async () => {
    const product = await newProduct(AGENT, 1000)
    expect(await product.cut(AGENT, 700)).toBe('done')
    expect(await product.cut(AGENT, 510)).toBe('done')
    expect(await product.cut(AGENT, 400)).toBe('asks')
    await run(OWNER, 'catalog.update-product', { product: product.ref, title: { en: 'Mug' } })
    expect(await product.cut(AGENT, 400)).toBe('asks')
    expect(await product.cut(OWNER, 500)).toBe('done')
    expect(await product.cut(AGENT, 400)).toBe('done')
  })

  it('is not got round by taking the product off the shop, or by a new variant', async () => {
    const product = await newProduct(OWNER, 1000)
    expect(await product.setStatus(AGENT, 'draft')).toBe('done')
    expect(await product.cut(AGENT, 10)).toBe('done')
    expect(await product.setStatus(AGENT, 'active')).toBe('asks')
    expect(await product.setStatus(OWNER, 'active')).toBe('done')

    const other = await newProduct(OWNER, 1000)
    const option = { key: 'color', name: { en: 'Color' }, values: [{ key: 'red', label: { en: 'Red' } }, { key: 'blue', label: { en: 'Blue' } }] }
    const variants = (price: number) => ({ product: other.ref, options: [option], variants: [
      { variant: other.variant, price: 1000, options: { color: 'red' } }, { price, options: { color: 'blue' } }] })
    expect(await outcome(AGENT, 'catalog.set-variants', variants(10))).toBe('asks')
    expect(await outcome(AGENT, 'catalog.set-variants', variants(600))).toBe('done')
  })

  it('leaves new products and drafts alone', async () => {
    const product = await newProduct(AGENT, 1000, 'draft')
    expect(await product.cut(AGENT, 10)).toBe('done')
    expect(await product.setStatus(AGENT, 'active')).toBe('done')
    expect(await product.cut(AGENT, 6)).toBe('done')
    expect(await product.cut(AGENT, 4)).toBe('asks')
  })

  it('shows the whole cut to a person, and runs once approved', async () => {
    const product = await newProduct(OWNER, 1000)
    await product.cut(AGENT, 600)
    const input = { product: product.ref, variants: [{ variant: product.variant, price: 300 }] }
    const { reference } = await ask('catalog.update-variants', input)
    expect(await product.price()).toBe(600)
    expect(await database.run(getApproval, { reference }, OWNER)).toMatchObject({
      changes: [{ target: product.ref, before: { variants: [{ price: 600 }] }, after: { variants: [{ price: 300 }] } }],
      summary: [{ name: 'variant', value: product.variant }, { name: 'price-was', value: 1000 }, { name: 'price-next', value: 300 }],
      titles: { [product.ref]: { en: 'Cup' } }, mayDecide: true,
    })
    await run(OWNER, 'catalog.adjust-stock', { changes: [{ variant: product.variant, by: 3 }], reason: 'received' }).catch(() => {})
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved', error: null })
    expect(await product.price()).toBe(300)
    // A person agreed to it, so it is the price to compare with.
    expect(await product.cut(AGENT, 200)).toBe('done')
  })

  it('makes a request stale when the price changed meanwhile', async () => {
    const product = await newProduct(OWNER, 1000)
    const { reference } = await ask('catalog.update-variants', { product: product.ref, variants: [{ variant: product.variant, price: 300 }] })
    await product.cut(OWNER, 900)
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'stale' })
    expect(await product.price()).toBe(900)
  })

  it('publishes a product with a cut price once approved', async () => {
    const product = await newProduct(OWNER, 1000)
    await product.setStatus(AGENT, 'archived')
    await product.cut(AGENT, 10)
    const { reference } = await ask('catalog.update-product', { product: product.ref, status: 'active' })
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved' })
    expect((await get(product.ref)).status).toBe('active')
  })

  it('compares with what a person last agreed to', () => {
    const step = (byAgent: boolean, before: number, after: number) => ({ byAgent, before: [{ ref: 'V-1', price: before }], after: [{ ref: 'V-1', price: after }] })
    expect(compareOffers([step(true, 100, 200), step(true, 200, 90)]).drops).toEqual([])
    expect(compareOffers([step(true, 100, 60), step(true, 60, 49)]).drops).toEqual([{ ref: 'V-1', was: 100, price: 49 }])
    expect(compareOffers([step(true, 100, 60), step(false, 60, 50), step(true, 50, 30)]).drops).toEqual([])
  })

  it('leaves an agent alone once a person published or approved the low price', async () => {
    for (const byApproval of [true, false]) {
      const product = await newProduct(OWNER, 1000)
      await product.setStatus(AGENT, 'draft')
      await product.cut(AGENT, 10)
      if (byApproval) await approveIt('catalog.update-product', { product: product.ref, status: 'active' })
      else await product.setStatus(OWNER, 'active')
      expect(await outcome(AGENT, 'catalog.update-product', { product: product.ref, title: { en: 'Mug' } })).toBe('done')
      expect(await product.cut(AGENT, 8)).toBe('done')
      expect(await product.cut(AGENT, 4)).toBe('asks')
    }
  })
})

const approveIt = async (operation: string, input: unknown) => {
  const { reference } = await ask(operation, input)
  expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved' })
}

describe.each(HOSTILE_NAMES.map(name => [name]))('a small and a full one, with an option called %s', (name) => {
  const setup = async () => {
    const product = await hostileProduct((operation, input) => run(OWNER, operation, input), [name])
    type Option = typeof product.options[number]
    const set = (smallIs: string, fullIs: string, change: (option: Option) => Option = option => option, prices = [1_000_000, 20_000_000]) => ({
      product: product.ref, options: product.options.map(change), variants: [
        { variant: product.small, price: prices[0], options: product.chosen(smallIs) }, { variant: product.full, price: prices[1], options: product.chosen(fullIs) }],
    })
    const swapLabels = (option: Option): Option => ({ ...option, values: option.values.map(value => ({ ...value, label: { en: value.key === 'small' ? 'Full' : 'Small' } })) })
    return { ...product, set, swapLabels, price: (variant: string, price: number) => ({ product: product.ref, variants: [{ variant, price }] }) }
  }

  it('cannot be swapped between a request and its approval', async () => {
    const { small, set, price } = await setup()
    const { reference } = await ask('catalog.update-variants', price(small, 10))
    expect(await outcome(AGENT, 'catalog.set-variants', set('full', 'small'))).toBe('asks')
    // Even if a person does it.
    expect(await outcome(OWNER, 'catalog.set-variants', set('full', 'small'))).toBe('done')
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'stale' })
  })

  it('makes a request to delete one stale as well', async () => {
    const { ref, small, set } = await setup()
    const { reference } = await ask('catalog.delete-variant', { product: ref, variant: small })
    await run(OWNER, 'catalog.set-variants', set('full', 'small'))
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'stale' })
  })

  it('cannot be swapped by an agent alone, by options or by labels', async () => {
    const { ref, small, set, swapLabels } = await setup()
    expect(await outcome(AGENT, 'catalog.set-variants', set('full', 'small'))).toBe('asks')
    expect(await outcome(AGENT, 'catalog.set-variants', set('small', 'full', swapLabels))).toBe('asks')
    // Both at once changes the keys, and nothing that a customer sees.
    expect(await outcome(AGENT, 'catalog.set-variants', set('full', 'small', swapLabels))).toBe('done')

    const { reference } = await ask('catalog.set-variants', set('full', 'small'))
    const shown = await database.run(getApproval, { reference }, OWNER)
    expect(shown).toMatchObject({ notes: ['variants-become'], variants: [
      { ref: small, price: 1_000_000, texts: [{ language: 'en', was: `${name}: Small`, becomes: `${name}: Full` }] }, { price: 20_000_000 }] })
    expect(JSON.stringify(shown)).not.toContain('[redacted]')
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved' })
    expect(await outcome(AGENT, 'catalog.update-product', { product: ref, title: { en: 'Scent' } })).toBe('done')
  })

  it('cannot be swapped while both cost the same for a moment, or while it is off the shop', async () => {
    const one = await setup()
    const same = [20_000_000, 20_000_000]
    expect(await outcome(AGENT, 'catalog.update-variants', one.price(one.small, 20_000_000))).toBe('done')
    expect(await outcome(AGENT, 'catalog.set-variants', one.set('full', 'small', undefined, same))).toBe('asks')

    const other = await setup()
    const setStatus = (status: string) => outcome(AGENT, 'catalog.update-product', { product: other.ref, status })
    expect(await setStatus('draft')).toBe('done')
    expect(await outcome(AGENT, 'catalog.set-variants', other.set('full', 'small'))).toBe('done')
    expect(await setStatus('active')).toBe('asks')
  })

  it('cannot be added again as a cheap copy', async () => {
    const { set, chosen } = await setup()
    const input = set('small', 'full', option => ({ ...option, values: [...option.values, { key: 'full2', label: { en: 'Full' } }] }))
    expect(await outcome(AGENT, 'catalog.set-variants', { ...input, variants: [...input.variants, { price: 1_000_000, options: chosen('full2') }] })).toBe('asks')
  })
})

it('lets an agent translate and correct names where all variants cost the same', async () => {
  const option = { key: 'color', name: { en: 'Color' }, values: [{ key: 'red', label: { en: 'Rde' } }, { key: 'blue', label: { en: 'Blue' } }] }
  const { ref } = await run(OWNER, 'catalog.create-product', { title: { en: 'Cup' }, status: 'active', options: [option], variants: [{ price: 1000, options: { color: 'red' } }, { price: 1000, options: { color: 'blue' } }] }) as Product
  const [red, blue] = (await get(ref)).variants
  const right = { ...option, name: { en: 'Color', fa: 'رنگ' }, values: [{ key: 'red', label: { en: 'Red', fa: 'قرمز' } }, { key: 'blue', label: { en: 'Blue', fa: 'آبی' } }] }
  expect(await outcome(AGENT, 'catalog.set-variants', { product: ref, options: [right], variants: [
    { variant: red!.ref, price: 1000, options: { color: 'red' } }, { variant: blue!.ref, price: 1000, options: { color: 'blue' } }] })).toBe('done')
  expect(await outcome(AGENT, 'catalog.update-variants', { product: ref, variants: [{ variant: red!.ref, price: 900 }] })).toBe('done')
})

describe('discount codes', () => {
  const create = (actor: Actor, code: string, more: object) => outcome(actor, 'discounts.create', { code, kind: 'percent', value: 10, ...more })
  const only = async (code: string) => (await database.db.select().from(discounts).where(eq(discounts.code, code)))[0]

  it('ask when they take off more than half', async () => {
    expect(await create(AGENT, 'HALF', { value: 50 })).toBe('done')
    expect(await create(AGENT, 'MOST', { value: 51 })).toBe('asks')
    expect(await only('MOST')).toBeUndefined()
    expect(await create(OWNER, 'MOST', { value: 90 })).toBe('done')
    expect(await create(AGENT, 'SUM1', { kind: 'amount', value: 1000 })).toBe('asks')
    expect(await create(AGENT, 'SUM2', { kind: 'amount', value: 1000, minimum: 1999 })).toBe('asks')
    expect(await create(AGENT, 'SUM3', { kind: 'amount', value: 1000, minimum: 2000 })).toBe('done')
  })

  it('ask when they are turned on or loosened, not when they get stricter', async () => {
    expect(await create(AGENT, 'LATER', { value: 100, active: false })).toBe('done')
    const discount = `D-${(await only('LATER'))!.id}`
    const update = (actor: Actor, patch: object) => outcome(actor, 'discounts.update', { discount, ...patch })
    expect(await update(AGENT, { minimum: 10 })).toBe('done')
    expect(await update(AGENT, { active: true })).toBe('asks')
    expect(await update(OWNER, { active: true, totalLimit: 5, endsAt: '2030-01-01T00:00:00Z' })).toBe('done')
    for (const looser of [{ minimum: 0 }, { totalLimit: 6 }, { totalLimit: null }, { endsAt: null }, { endsAt: '2031-01-01T00:00:00Z' }]) expect(await update(AGENT, looser)).toBe('asks')
    for (const stricter of [{ minimum: 20 }, { totalLimit: 4 }, { phoneLimit: 1 }, { startsAt: '2029-01-01T00:00:00Z' }, { active: false }]) expect(await update(AGENT, stricter)).toBe('done')

    const small = `D-${(await only('SUM3'))!.id}`
    expect(await outcome(AGENT, 'discounts.update', { discount: small, minimum: 5 })).toBe('asks')
  })

  it('are made once approved', async () => {
    const { reference } = await ask('discounts.create', { code: 'GIFT', kind: 'percent', value: 100, totalLimit: 1 })
    const endless = await ask('discounts.create', { code: 'ENDLESS', kind: 'percent', value: 100 })
    expect(await database.run(getApproval, { reference }, OWNER)).toMatchObject({ notes: [] })
    expect(await database.run(getApproval, { reference: endless.reference }, OWNER)).toMatchObject({ notes: ['discount-without-limit'] })
    expect(await only('GIFT')).toBeUndefined()
    const [row] = await database.db.select().from(approvals).where(eq(approvals.id, reference))
    expect(row!.changes).toMatchObject([{ target: 'new-discount', after: { code: 'GIFT', value: 100, totalLimit: 1 } }])
    expect(row!.changes[0]!.after).not.toHaveProperty('ref')
    expect(await database.run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved' })
    expect(await only('GIFT')).toMatchObject({ active: true })
    const taken = await ask('discounts.create', { code: 'AGAIN', kind: 'percent', value: 100 })
    await create(OWNER, 'AGAIN', {})
    expect(await database.run(approve, { reference: taken.reference }, OWNER)).toMatchObject({ status: 'stale', error: { code: 'conflict' } })
  })
})
