import { randomBytes } from 'node:crypto'
import { count, eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { secretField } from '../../shared/private-fields'
import { removeExpired } from '../../server/cleanup'
import type { Database } from '../../server/db/client'
import { requests, secrets } from '../../server/db/schema'
import { createProduct, getProduct } from '../../server/operations/catalog/products'
import { adjustStock } from '../../server/operations/catalog/stock'
import { defineOperation } from '../../server/operations/define'
import { OperationError } from '../../server/operations/errors'
import type { RunOperation } from '../../server/operations/runner'
import { EDITOR, mcpActor, OWNER, testDatabase } from '../support/database'

let pool: pg.Pool
let db: Database
let run: RunOperation
beforeAll(async () => { ({ pool, db, run } = await testDatabase()) })
afterAll(() => pool.end())

const newId = () => randomBytes(16).toString('hex')
let ran = 0
let cleaned = 0
let refuse = false
afterEach(() => {
  ran = 0
  cleaned = 0
  refuse = false
})

const write = defineOperation({
  name: 'test.once',
  description: 'For tests',
  kind: 'write',
  input: z.strictObject({ name: z.string(), pause: z.number().default(0), password: secretField('For tests', { max: 100 }).optional() }),
  permission: 'settings.write',
  risk: 'direct',
  prepare: async ctx => void ctx.afterRollback(() => cleaned++),
  async run(ctx, { name, pause, password }) {
    ran++
    await ctx.db.insert(secrets).values({ name: `${name}-${ran}`, ciphertext: 'x' })
    ctx.audit({ target: `test/${name}`, after: { name } })
    await new Promise(resolve => setTimeout(resolve, pause))
    if (refuse) throw new OperationError('conflict', 'Not now')
    return { name, run: ran, at: ctx.now, password }
  },
})

describe('a write with a request id', () => {
  it('changes stock once, however often it is sent', async () => {
    const product = await run(createProduct, { title: { en: 'Bag' }, variants: [{ price: 1000, stock: 5 }] }, EDITOR)
    const input = { items: [{ variant: product.variants[0]!.ref, change: 10 }], reason: 'received' }
    const requestId = newId()
    const first = await run(adjustStock, input, EDITOR, { requestId })
    expect(await run(adjustStock, input, EDITOR, { requestId })).toEqual(first)
    expect((await run(getProduct, { product: product.ref }, EDITOR)).variants[0]!.stock).toBe(15)
    // Meant as another delivery.
    await run(adjustStock, input, EDITOR, { requestId: newId() })
    expect((await run(getProduct, { product: product.ref }, EDITOR)).variants[0]!.stock).toBe(25)
  })

  it('creates one product for two attempts at the same moment, and gives both its reference', async () => {
    const requestId = newId()
    const attempts = await Promise.all([1, 2, 3].map(() => run(createProduct, { title: { en: 'Twice' }, variants: [{ price: 1 }] }, EDITOR, { requestId })))
    expect(new Set(attempts.map(({ ref }) => ref)).size).toBe(1)
  })

  it('answers a repeat like the first time, as JSON, and undoes what it prepared', async () => {
    const requestId = newId()
    const attempts = await Promise.all([run(write, { name: 'a', pause: 100 }, OWNER, { requestId }), run(write, { name: 'a', pause: 100 }, OWNER, { requestId })])
    expect(ran).toBe(1)
    expect(cleaned).toBe(1)
    const [first, second] = attempts.map(answer => JSON.parse(JSON.stringify(answer)) as unknown)
    expect(first).toEqual(second)
  })

  it('leaves no trace when it fails, so that it can be tried again', async () => {
    const requestId = newId()
    refuse = true
    await expect(run(write, { name: 'b' }, OWNER, { requestId })).rejects.toMatchObject({ code: 'conflict' })
    refuse = false
    await expect(run(write, { name: 'b' }, OWNER, { requestId })).resolves.toMatchObject({ run: 2 })
  })

  it('is refused for another input or a bad id, and belongs to one person', async () => {
    const requestId = newId()
    await run(write, { name: 'c' }, OWNER, { requestId })
    await expect(run(write, { name: 'other' }, OWNER, { requestId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'request_id_reused' } })
    await expect(run(write, { name: 'c' }, OWNER, { requestId: '1' })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(run(write, { name: 'c' }, mcpActor(new Set(['settings.write'])), { requestId })).resolves.toMatchObject({ run: 2 })
    // Permission comes first, also for an answer that exists.
    await expect(run(write, { name: 'c' }, { ...OWNER, role: 'editor' } as typeof OWNER, { requestId })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('keeps no secret, and says that it was done instead of doing it again', async () => {
    const requestId = newId()
    const input = { name: 'd', password: 'correct horse battery' }
    await run(write, input, OWNER, { requestId })
    await expect(run(write, input, OWNER, { requestId })).rejects.toMatchObject({ details: { reason: 'already_done' } })
    expect(ran).toBe(1)
    const rows = JSON.stringify(await db.select().from(requests))
    expect(rows).not.toContain('correct horse')
    expect(rows).not.toContain(requestId)
  })

  it('is forgotten after a day', async () => {
    const requestId = newId()
    await run(write, { name: 'e' }, OWNER, { requestId })
    await removeExpired(db, Date.now() + 23 * 60 * 60 * 1000)
    await run(write, { name: 'e' }, OWNER, { requestId })
    expect(ran).toBe(1)
    await removeExpired(db, Date.now() + 25 * 60 * 60 * 1000)
    expect(await db.select({ rows: count() }).from(requests).where(eq(requests.operation, 'test.once'))).toEqual([{ rows: 0 }])
  })
})
