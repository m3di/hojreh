import { eq, sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PERMISSIONS, ROLE_PERMISSIONS } from '../../shared/permissions'
import { personalField, secretField } from '../../shared/private-fields'
import { personal } from '../../server/security/redact'
import type { Database } from '../../server/db/client'
import { auditLog, secrets } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { hasPermission, VISITOR } from '../../server/operations/actor'
import { defineOperation } from '../../server/operations/define'
import { OperationError } from '../../server/operations/errors'
import { createRegistry } from '../../server/operations/registry'
import { createRunner } from '../../server/operations/runner'
import type { RunOperation } from '../../server/operations/runner'
import { EDITOR, mcpActor, OWNER, testDatabase } from '../support/database'

let pool: pg.Pool
let db: Database
let run: RunOperation

beforeAll(async () => { ({ pool, db, run } = await testDatabase()) })
afterAll(() => pool.end())
afterEach(() => { vi.restoreAllMocks() })

const base = {
  description: 'For tests', input: z.strictObject({ name: z.string() }), permission: 'settings.write', risk: 'direct',
} as const

/** Writes a row, so a rollback can be seen. */
const write = defineOperation({
  ...base,
  name: 'test.write',
  kind: 'write',
  async run(ctx, { name }) {
    await ctx.db.insert(secrets).values({ name, ciphertext: 'x' })
    ctx.audit({ target: `test/${name}`, before: null, after: { name } })
    if (name === 'fails') throw new Error('postgres://user:hunter2@db')
    return { name }
  },
})

const exists = async (name: string) => (await db.select().from(secrets).where(eq(secrets.name, name))).length === 1
const auditOf = (target: string) => db.select().from(auditLog).where(eq(auditLog.target, target))
const codeOf = (work: Promise<unknown>) => work.then(() => 'ok', (error: OperationError) => error.code)

describe('runner', () => {
  it('runs a write and records who changed what', async () => {
    await expect(run(write, { name: 'one' }, OWNER)).resolves.toEqual({ name: 'one' })
    expect(await exists('one')).toBe(true)
    expect(await auditOf('test/one')).toMatchObject([{
      operation: 'test.write', actorType: 'staff', actorLabel: 'Owner', before: null, after: { name: 'one' },
    }])
  })

  it('records the MCP connection', async () => {
    await run(write, { name: 'agent' }, mcpActor(new Set(['settings.write'])))
    expect(await auditOf('test/agent')).toMatchObject([{ actorType: 'mcp', connectionId: 'c1', actorLabel: 'Owner via Test agent' }])
  })

  it('names bad fields without repeating their values', async () => {
    const error = await run(write, { name: 5, extra: 'hunter2' }, OWNER).catch(caught => caught)
    expect(error).toBeInstanceOf(OperationError)
    expect(error.toJSON()).toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'name' }, { code: 'unrecognized_keys' }] } })
    expect(JSON.stringify(error)).not.toContain('hunter2')
  })

  it('rolls back everything on failure and hides the reason from the caller', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = await run(write, { name: 'fails' }, OWNER).catch(caught => caught)
    expect(error.code).toBe('internal')
    expect(JSON.stringify(error)).not.toContain('hunter2')
    expect(await exists('fails')).toBe(false)
    expect(await auditOf('test/fails')).toEqual([])
  })

  it('does not log the values of a failed query', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await run(write, { name: 'hunter2' }, OWNER)
    await run(write, { name: 'hunter2' }, OWNER).catch(() => {})
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toContain('23505')
    expect(log.mock.calls[0]![0]).not.toContain('hunter2')
  })

  it('refuses a write that forgets its audit entry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const silent = defineOperation({
      ...base, name: 'test.silent', kind: 'write',
      run: ctx => ctx.db.insert(secrets).values({ name: 'silent', ciphertext: 'x' }).then(() => null),
    })
    expect(await codeOf(run(silent, { name: 'x' }, OWNER))).toBe('internal')
    expect(await exists('silent')).toBe(false)
  })

  it('gives reads a transaction that cannot write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sneaky = defineOperation({
      ...base, name: 'test.sneaky', kind: 'read',
      run: ctx => ctx.db.execute(sql`insert into secrets (name, ciphertext) values ('sneaky', 'x')`).then(() => null),
    })
    expect(await codeOf(run(sneaky, { name: 'x' }, OWNER))).toBe('internal')
    expect(await exists('sneaky')).toBe(false)
  })
})

describe('permissions', () => {
  const never = defineOperation({ ...write, name: 'test.never', risk: 'never' })
  const approval = defineOperation({ ...write, name: 'test.approval', risk: 'approval', review: async () => [] })
  const open = defineOperation({ ...base, name: 'test.open', kind: 'read', permission: 'public', run: async () => 'open' })
  const all = new Set(PERMISSIONS)

  it('lets each actor do only what they may', async () => {
    expect(await codeOf(run(write, { name: 'a' }, EDITOR))).toBe('forbidden')
    expect(await codeOf(run(write, { name: 'b' }, VISITOR))).toBe('unauthenticated')
    expect(await codeOf(run(open, { name: 'c' }, VISITOR))).toBe('ok')
    expect(await codeOf(run(write, { name: 'd' }, { type: 'system', reason: 'test' }))).toBe('ok')
  })

  it('never gives MCP more than its scopes and its person\'s role', async () => {
    expect(await codeOf(run(write, { name: 'e' }, mcpActor(new Set(['theme.write']))))).toBe('forbidden')
    expect(await codeOf(run(write, { name: 'f' }, mcpActor(all, 'editor')))).toBe('forbidden')
    expect(await codeOf(run(write, { name: 'g' }, mcpActor(all)))).toBe('ok')
  })

  it('refuses risky operations through MCP even with every scope', async () => {
    expect(await codeOf(run(never, { name: 'h' }, mcpActor(all)))).toBe('not_available')
    expect(await codeOf(run(approval, { name: 'i' }, mcpActor(all)))).toBe('approval_required')
    expect(await codeOf(run(approval, { name: 'j' }, OWNER))).toBe('ok')
    expect(await exists('h')).toBe(false)
    expect(await exists('i')).toBe(false)
  })

  it('lists for MCP only what it can use', () => {
    const list = createRegistry([write, never, approval, open])
    expect(list.forMcp(mcpActor(all)).map(item => item.name)).toEqual(['test.write', 'test.approval'])
    expect(list.forMcp(mcpActor(new Set()))).toEqual([])
    expect(() => createRegistry([write, write])).toThrow('Two operations')
  })

  it('keeps staff, secrets and history away from MCP', () => {
    const visible = registry.forMcp(mcpActor(all)).map(item => item.name)
    expect(visible.filter(name => /^(?:staff|audit)\./.test(name))).toEqual([])
    expect(visible).not.toContain('drivers.configure')
  })

  it('makes each role a subset of the one above', () => {
    for (const permission of ROLE_PERMISSIONS.editor) expect(ROLE_PERMISSIONS.manager.has(permission)).toBe(true)
    expect(hasPermission({ ...OWNER, role: 'manager' } as typeof OWNER, 'staff.manage')).toBe(false)
    expect([...ROLE_PERMISSIONS.owner]).toEqual([...PERMISSIONS])
  })
})

describe('audit redaction', () => {
  it('removes marked fields wherever their value turns up, and secret-looking names', async () => {
    const login = defineOperation({
      ...base,
      name: 'test.connect',
      kind: 'write',
      input: z.strictObject({
        user: z.string(),
        options: z.array(z.strictObject({ pin: secretField('A pin') }).optional()),
      }),
      async run(ctx, input) {
        ctx.markSecret('dynamic-value')
        ctx.audit({
          target: 'test/connect',
          before: { password: 'old one', nested: [{ apiKey: 'k', hasToken: true }] },
          after: { ...input, note: 'url?pin=84213', other: 'has dynamic-value inside', plain: 'kept' },
        })
        return null
      },
    })
    await run(login, { user: 'sam', options: [{ pin: '84213' }, undefined] }, OWNER)
    const [row] = await auditOf('test/connect')
    expect(row!.before).toEqual({ password: '[redacted]', nested: [{ apiKey: '[redacted]', hasToken: true }] })
    expect(row!.after).toMatchObject({
      user: 'sam', options: [{ pin: '[redacted]' }, null], note: '[redacted]', other: '[redacted]', plain: 'kept',
    })
  })
})

describe('personal data', () => {
  const address = z.strictObject({ province: z.string(), street: z.string(), plate: z.number() })
  const checkout = defineOperation({
    ...base,
    name: 'test.checkout',
    kind: 'write',
    permission: 'public',
    input: z.strictObject({
      phone: personalField(z.string().transform(value => value.replaceAll(' ', ''))).optional(),
      address: personalField(address),
      note: z.string(),
    }),
    async run(ctx, input) {
      ctx.audit({
        target: 'O-1',
        before: { phone: '09120000000', address: input.address, status: 'new', recipient: personal('Leila Karimi'), postcode: null },
        after: {
          ...input, status: 'placed', recipient: personal('Leila Karimi'), postcode: null, amount: 7,
          summary: personal(`Order for Leila Karimi, call ${input.phone}`), copied: [personal(input.address.street)],
        },
      })
      return null
    },
  })

  it('shows that it changed, never what it is', async () => {
    const input = { phone: '0935 111 2222', address: { province: 'Yazd', street: 'Bagh Street', plate: 7 }, note: 'ring twice' }
    await run(checkout, input, VISITOR)
    const [row] = await auditOf('O-1')
    expect(row!.before).toEqual({
      phone: '[personal]', address: '[personal]', status: 'new', recipient: '[personal]', postcode: null,
    })
    expect(row!.after).toEqual({
      phone: '[personal, changed]', address: '[personal]', note: 'ring twice', status: 'placed', recipient: '[personal]', postcode: null,
      summary: '[personal, changed]', copied: ['[personal, changed]'],
      // The same as the plate, but nobody marked it: what one field holds never hides another.
      amount: 7,
    })
    expect(JSON.stringify(row)).not.toMatch(/0912|0935|Leila|Bagh|Yazd/)
  })

  it('hides an old value also when the field was not sent', async () => {
    await run(checkout, { address: { province: 'Fars', street: 'Zand Street', plate: 1 }, note: '' }, VISITOR)
    const rows = await auditOf('O-1')
    expect(rows).toHaveLength(2)
    expect(JSON.stringify(rows)).not.toContain('0912')
  })
})

describe('after commit', () => {
  const later = defineOperation({
    ...base,
    name: 'test.later',
    kind: 'write',
    input: z.strictObject({ name: z.string(), fail: z.boolean().default(false), work: z.array(z.custom<() => unknown>()) }),
    async run(ctx, { name, fail, work }) {
      await ctx.db.insert(secrets).values({ name, ciphertext: 'x' })
      ctx.audit({ target: name })
      work.forEach(item => ctx.afterCommit(item))
      if (fail) throw new OperationError('conflict', 'No')
      return 'saved'
    },
  })

  it('sees the committed change, in order, and cannot turn a saved write into a failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: unknown[] = []
    const result = await run(later, {
      name: 'later',
      work: [
        // Another connection: it finds the row only when the transaction is over.
        async () => seen.push(await exists('later')),
        async () => { throw new Error('provider is down') },
        () => seen.push('last'),
      ],
    }, OWNER)
    expect(result).toBe('saved')
    expect(seen).toEqual([true, 'last'])
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toContain('test.later after commit')
  })

  it('does not run when the write is rolled back', async () => {
    const work = vi.fn()
    expect(await codeOf(run(later, { name: 'undone', fail: true, work: [work] }, OWNER))).toBe('conflict')
    expect(await exists('undone')).toBe(false)
    expect(work).not.toHaveBeenCalled()
  })
})

describe('prepare', () => {
  const steps: string[] = []
  const prepared = defineOperation({
    ...base,
    name: 'test.prepared',
    kind: 'write',
    input: z.strictObject({ failAt: z.enum(['prepare', 'run', 'never']) }),
    async prepare(ctx, { failAt }) {
      steps.push('prepare')
      ctx.afterRollback(() => { throw new Error('cannot clean') })
      ctx.afterRollback(() => steps.push('clean'))
      if (failAt === 'prepare') throw new OperationError('conflict', 'No')
      return 'file'
    },
    async run(ctx, { failAt }, file) {
      steps.push(`run with ${file}`)
      ctx.audit({ target: 'prepared' })
      if (failAt === 'run') throw new OperationError('conflict', 'No')
      return file
    },
  })

  it('runs before the transaction and only for callers who may, and is cleaned up after any failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(run(prepared, { failAt: 'never' }, VISITOR)).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(run(prepared, { failAt: 'maybe' }, OWNER)).rejects.toMatchObject({ code: 'invalid_input' })
    expect(steps).toEqual([])
    expect(await run(prepared, { failAt: 'never' }, OWNER)).toBe('file')
    expect(steps.splice(0)).toEqual(['prepare', 'run with file'])
    await expect(run(prepared, { failAt: 'prepare' }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
    expect(steps.splice(0)).toEqual(['prepare', 'clean'])
    await expect(run(prepared, { failAt: 'run' }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
    expect(steps).toEqual(['prepare', 'run with file', 'clean'])
    expect(log.mock.calls[0]![0]).toContain('test.prepared after rollback')
  })
})

describe('collisions and lost connections', () => {
  const failure = (code: string) => Object.assign(new Error('from the database'), { code, severity: 'ERROR' })

  it('repeats only the transaction after a deadlock, with a clean slate', async () => {
    const log: string[] = []
    let failures = 2
    const colliding = defineOperation({
      ...base,
      name: 'test.colliding',
      kind: 'write',
      async prepare(ctx) {
        log.push('prepare')
        ctx.afterRollback(() => log.push('undo prepare'))
      },
      async run(ctx, { name }) {
        log.push('run')
        ctx.afterRollback(() => log.push('undo run'))
        ctx.afterCommit(() => log.push('after commit'))
        ctx.audit({ target: `collision/${name}` })
        await ctx.db.insert(secrets).values({ name, ciphertext: 'x' })
        if (failures-- > 0) throw failure(failures ? '40P01' : '40001')
        return name
      },
    })
    expect(await run(colliding, { name: 'twice' }, OWNER)).toBe('twice')
    expect(log.splice(0)).toEqual(['prepare', 'run', 'undo run', 'run', 'undo run', 'run', 'after commit'])
    expect(await db.select().from(auditLog).where(eq(auditLog.target, 'collision/twice'))).toHaveLength(1)

    vi.spyOn(console, 'error').mockImplementation(() => {})
    failures = 100
    expect(await codeOf(run(colliding, { name: 'always' }, OWNER))).toBe('internal')
    expect(log.filter(item => item === 'run')).toHaveLength(5)
    expect([log.filter(item => item === 'prepare').length, log.at(-1)]).toEqual([1, 'undo prepare'])
    expect(await exists('always')).toBe(false)
  })

  it('keeps files when the connection is lost during COMMIT, and removes them when the server refused it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const undo = vi.fn()
    const storing = defineOperation({ ...base, name: 'test.storing', kind: 'write', async run(ctx, { name }) {
      ctx.afterRollback(undo)
      ctx.audit({ target: name })
    } })
    const failingCommit = (error: Error) => createRunner({
      transaction: async (work: (tx: unknown) => Promise<unknown>) => {
        await db.transaction(tx => work(tx) as never)
        throw error
      },
    } as never)
    for (const lost of [new Error('Connection terminated unexpectedly'), failure('57P01'), failure('40003')]) {
      expect(await codeOf(failingCommit(lost)(storing, { name: 'lost' }, OWNER))).toBe('internal')
    }
    expect(undo).not.toHaveBeenCalled()
    expect(log.mock.calls[0]![0]).toContain('outcome unknown')
    expect(await codeOf(failingCommit(failure('23503'))(storing, { name: 'refused' }, OWNER))).toBe('internal')
    expect(undo).toHaveBeenCalledOnce()
  })

  it('shows a read one state of the database from start to end', async () => {
    const reading = defineOperation({ ...base, name: 'test.reading', kind: 'read', async run(ctx, { name }) {
      const count = () => ctx.db.$count(secrets, eq(secrets.name, name))
      const before = await count()
      await db.insert(secrets).values({ name, ciphertext: 'x' })
      return [before, await count()]
    } })
    expect(await run(reading, { name: 'appears' }, OWNER)).toEqual([0, 0])
  })

  it('refuses text that cannot be stored, wherever it is, without repeating it', async () => {
    const nested = defineOperation({ ...base, name: 'test.nested', kind: 'read', input: z.strictObject({ list: z.array(z.record(z.string(), z.string())) }), run: async () => 'ok' })
    for (const bad of ['a\0b', '\uD83D', 'x\uDE00']) {
      await expect(run(nested, { list: [{ fa: 'fine' }, { en: bad }] }, OWNER)).rejects.toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'list.1.en' }] } })
      await expect(run(nested, { list: [{ [bad]: 'x' }] }, OWNER)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    expect(await run(nested, { list: [{ en: '😀 é\n' }] }, OWNER)).toBe('ok')
  })
})
