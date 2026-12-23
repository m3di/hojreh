import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { z } from 'zod'
import { defineOperation } from '../../server/operations/define'
import { OperationError } from '../../server/operations/errors'
import { createRunner } from '../../server/operations/runner'
import { OWNER, testDatabase } from '../support/database'

let database: Awaited<ReturnType<typeof testDatabase>>
beforeAll(async () => { database = await testDatabase() })
afterAll(() => database.pool.end())

const steps: string[] = []
beforeEach(() => { steps.length = 0 })

const base = { description: 'For tests', kind: 'write', permission: 'settings.write', risk: 'direct' } as const

const inner = defineOperation({
  ...base,
  name: 'test.inner',
  input: z.strictObject({ fails: z.boolean() }),
  async prepare(ctx) {
    steps.push('prepare')
    ctx.afterRollback(() => steps.push('undo file'))
    return ctx.now
  },
  async run(ctx, { fails }, preparedAt) {
    steps.push(preparedAt === ctx.now ? 'run' : 'run at another time')
    ctx.afterCommit(() => steps.push('send'))
    ctx.audit({ target: 'inner' })
    if (fails) throw new OperationError('conflict', 'No')
  },
})

const outer = defineOperation({
  ...base,
  name: 'test.outer',
  input: z.strictObject({ innerFails: z.boolean().default(false), checkFails: z.boolean().default(false), outerFails: z.boolean().default(false) }),
  async run(ctx, { innerFails, checkFails, outerFails }) {
    const check = () => { if (checkFails) throw new OperationError('conflict', 'Not that') }
    await createRunner(ctx.db, { outer: ctx, check })(inner, { fails: innerFails }, ctx.actor).catch(() => steps.push('caught'))
    ctx.audit({ target: 'outer' })
    steps.push('outer done')
    if (outerFails) throw new OperationError('conflict', 'No')
  },
})

it('waits for the outer commit', async () => {
  await database.run(outer, {}, OWNER)
  expect(steps).toEqual(['prepare', 'run', 'outer done', 'send'])
})

it('cleans up a nested run when the outer one is rolled back', async () => {
  await expect(database.run(outer, { outerFails: true }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
  expect(steps).toEqual(['prepare', 'run', 'outer done', 'undo file'])
})

it('cleans up at once when the nested run fails or is refused', async () => {
  for (const input of [{ innerFails: true }, { checkFails: true }]) {
    steps.length = 0
    await database.run(outer, input, OWNER)
    expect(steps).toEqual(['prepare', 'run', 'undo file', 'caught', 'outer done'])
  }
})

it('does not prepare for whoever may not run it, or with wrong input', async () => {
  await expect(database.run(inner, { fails: false }, { type: 'visitor' })).rejects.toMatchObject({ code: 'unauthenticated' })
  await expect(database.run(inner, {}, OWNER)).rejects.toMatchObject({ code: 'invalid_input' })
  expect(steps).toEqual([])
})

it('gives a deadlock to the outer operation, which starts all of it again', async () => {
  let attempts = 0
  const colliding = defineOperation({
    ...base,
    name: 'test.colliding',
    input: z.strictObject({}),
    async run(ctx) {
      steps.push(`try ${++attempts}`)
      ctx.afterCommit(() => steps.push('send'))
      ctx.afterRollback(() => steps.push('undo'))
      if (attempts === 1) await ctx.db.execute(`do $$ begin raise exception 'collision' using errcode = '40P01'; end $$`)
      ctx.audit({ target: 'colliding' })
    },
  })
  const around = defineOperation({
    ...base,
    name: 'test.around',
    input: z.strictObject({}),
    async run(ctx) {
      steps.push('outer')
      await createRunner(ctx.db, { outer: ctx })(colliding, {}, ctx.actor)
      ctx.audit({ target: 'around' })
    },
  })
  await database.run(around, {}, OWNER)
  expect(steps).toEqual(['outer', 'try 1', 'undo', 'outer', 'try 2', 'send'])
})
