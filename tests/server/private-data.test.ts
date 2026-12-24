import { randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { approvals, auditLog, mcpConnections, orderEvents, staff, unknownPayments } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { staffIdOf } from '../../server/operations/actor'
import type { AnyOperation, OperationContext } from '../../server/operations/define'
import { approve, getApproval, requestApproval } from '../../server/operations/mcp/approvals'
import { createRunner } from '../../server/operations/runner'
import { collectPrivate, leaves, noPrivateValues, personalTexts } from '../../server/security/redact'
import { PERMISSIONS } from '../../shared/permissions'
import { mcpActor, OWNER, testDatabase } from '../support/database'
import { placeInput, placeSample, prepareSale, sampleOrder } from '../support/samples'
import type { Run } from '../support/samples'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => {
  database = await testDatabase()
  const staffId = staffIdOf(OWNER)!
  await database.db.insert(staff).values({ id: staffId, name: 'Owner', email: 'owner@example.com', role: 'owner', passwordHash: 'x' })
  await database.db.insert(mcpConnections).values({ id: 'c1', staffId, kind: 'token', name: 'Test agent', scopes: [...PERMISSIONS], expiresAt: new Date(Date.now() + 86_400_000) })
})
afterAll(() => database.pool.end())

type Case = (run: Run) => Promise<(text: string) => Record<string, unknown>>

/** One for every write with a personal field: an input whose personal text is the given one. Every other field is filled too. */
const paid = async (run: Run) => {
  const order = await sampleOrder(run, 'manual-transfer')
  await run('orders.confirm-transfer', { order })
  return order
}
const CASES: Record<string, Case> = {
  'checkout.place': async (run) => {
    const { started, basket } = await prepareSale(run)
    const input = placeInput(started, basket.fingerprint, 'manual-transfer')
    return note => ({ ...input, contact: { ...input.contact, name: 'Leila Karimi', address: 'Bagh Street 9', note } })
  },
  'orders.send-transfer-reference': async (run) => {
    const { number, key } = await placeSample(run, 'manual-transfer')
    return text => ({ number, key, reference: text.replace(/[^\p{L}\p{N}/ -]/gu, '').slice(0, 40).padEnd(4, '0') })
  },
  'orders.prepare': async run => paid(run).then(order => note => ({ order, note })),
  'orders.ship': async run => paid(run).then(order => note => ({ order, carrier: 'Post', trackingCode: 'TRACK-778', trackingUrl: 'https://post.example/TRACK-778', note })),
  'orders.deliver': async run => paid(run).then(order => note => ({ order, note })),
  'orders.add-note': async run => paid(run).then(order => note => ({ order, note })),
  'orders.cancel': async run => paid(run).then(order => note => ({ order, restock: false, note })),
  'orders.record-refund': async run => paid(run).then(order => note => ({ order, amount: 1500, refundedBefore: 0, reference: 'R-1', note })),
  'orders.clear-attention': async (run) => {
    const { number, key } = await placeSample(run, 'manual-transfer')
    await run('orders.cancel', { order: number })
    await run('orders.send-transfer-reference', { number, key, reference: 'REF-12345' })
    return note => ({ order: number, attention: 'transfer-check', resolution: 'agreed-with-customer', note })
  },
  'orders.reopen': async (run) => {
    // Its goods were sold elsewhere before the money came, and are back now.
    const { number } = await placeSample(run, 'manual-transfer')
    await database.pool.query('delete from stock_reservations')
    await database.pool.query('update orders set stock_state = \'none\', payment_state = \'paid\', hold_until = null, attention = array[\'paid-without-stock\'] where number = $1', [number])
    return note => ({ order: number, note })
  },
  'payments.close-unknown': async () => {
    const [row] = await database.db.insert(unknownPayments).values({ driver: 'zarinpal', reference: randomUUID(), amount: 5000 }).returning()
    return note => ({ id: row!.id, note })
  },
}

const CANARY = 'Leila Karimi of Bagh Street 9'

/** Does something and undoes it, giving what it looked like in between. */
async function tried<T>(work: (ctx: OperationContext) => Promise<T>): Promise<T> {
  let result: T
  class Undo extends Error {}
  await database.db.transaction(async (db) => {
    result = await work({ db, actor: OWNER, now: new Date(), audit() {}, markSecret() {}, afterCommit() {}, afterRollback() {} })
    throw new Undo()
  }).catch((error) => {
    if (!(error instanceof Undo)) throw error
  })
  return result!
}

/** The rows of the audit log that an operation writes. A new order has another number each time. */
const logged = (operation: AnyOperation, input: unknown) => tried(async (ctx) => {
  await createRunner(ctx.db, { outer: ctx })(operation, input, OWNER)
  const rows = await ctx.db.select({ target: auditLog.target, before: auditLog.before, after: auditLog.after }).from(auditLog)
    .where(eq(auditLog.operation, operation.name)).orderBy(desc(auditLog.id)).limit(1)
  return operation.name === 'checkout.place' ? rows.map(({ before, after }) => ({ before, after })) : rows
})

describe('operations with personal fields', () => {
  const names = (operation: AnyOperation) => {
    const found = noPrivateValues()
    collectPrivate(operation.input, {}, found)
    return found.personalNames
  }
  const all = registry.all().filter(operation => names(operation).size)
  const writes = all.filter(operation => operation.kind === 'write')

  it('are all covered here', () => {
    expect(writes.map(operation => operation.name).sort()).toEqual(Object.keys(CASES).sort())
  })

  it('give no other field of their input a name that hides it', () => {
    for (const operation of all) {
      const { shape } = operation.input as z.ZodObject
      for (const [name, field] of Object.entries(shape)) {
        const own = noPrivateValues()
        collectPrivate(field as z.ZodType, undefined, own)
        const isPersonal = personalTexts(operation.input, { [name]: 'text' }).length > 0
        if (!isPersonal) expect(names(operation).has(name), `${operation.name}: ${name}`).toBe(false)
      }
    }
  })

  it.each(writes.map(operation => [operation.name, operation] as const))('%s keeps personal texts out of the log, and they hide nothing', async (name, operation) => {
    const input = await CASES[name]!((other, value) => database.run(registry.get(other)!, value, OWNER))
    const rows = await logged(operation, input(CANARY))
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(rows)).not.toMatch(/Leila|Bagh/)
    // Whoever writes the text may copy anything else that is shown, and it still is.
    const others = new Set([...leaves(rows), ...leaves(input('')), 'personal', 'goods-not-returned', '1'].filter(text => text && !text.startsWith('[')))
    for (const text of others) expect(await logged(operation, input(text)), text).toEqual(rows)
  }, 60_000)

  const asked = writes.filter(operation => operation.risk === 'approval')
  it.each(asked.map(operation => [operation.name, operation] as const))('%s shows whoever approves everything, with the agent\'s text apart', async (name) => {
    const input = await CASES[name]!((other, value) => database.run(registry.get(other)!, value, OWNER))
    const agent = mcpActor(new Set([...PERMISSIONS]))
    const ask = (text: string) => tried(async (ctx) => {
      const run = createRunner(ctx.db, { outer: ctx })
      const { reference } = await run(requestApproval, { operation: name, input: input(text) }, agent)
      const [stored] = await ctx.db.select().from(approvals).where(eq(approvals.id, reference))
      expect(JSON.stringify(stored)).not.toContain(CANARY)
      const { changes, summary, notes, writtenByAgent } = await run(getApproval, { reference }, OWNER) as { changes: unknown, summary: unknown, notes: unknown, writtenByAgent: unknown }
      expect(writtenByAgent).toEqual([{ field: 'note', text }])
      expect(await run(approve, { reference }, OWNER)).toMatchObject({ status: 'approved' })
      const [event] = await ctx.db.select().from(orderEvents).orderBy(desc(orderEvents.id)).limit(1)
      if (name.startsWith('orders.')) expect(event).toMatchObject({ note: text, actorLabel: 'Owner', data: { askedBy: 'Owner via Test agent' } })
      return { changes, summary, notes }
    })
    const seen = await ask(CANARY)
    for (const text of new Set([...leaves(seen), ...leaves(input(''))].filter(text => text && !text.startsWith('[')))) expect(await ask(text), text).toEqual(seen)
  }, 60_000)
})
