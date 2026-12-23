import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { staff } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { staffIdOf } from '../../server/operations/actor'
import type { AuditEntry, OperationContext } from '../../server/operations/define'
import { createRunner } from '../../server/operations/runner'
import { OWNER, testDatabase } from '../support/database'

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
