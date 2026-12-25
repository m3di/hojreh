import { and, eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { insertConnection } from '../../server/auth/connections'
import { createLogin } from '../../server/auth/login'
import { verifyPassword } from '../../server/auth/password'
import { createSession, readSession } from '../../server/auth/sessions'
import type { Database } from '../../server/db/client'
import { auditLog, mcpConnections, sessions, staff } from '../../server/db/schema'
import type { Actor } from '../../server/operations/actor'
import type { RunOperation } from '../../server/operations/runner'
import { createStaff, listStaff, resetStaffPassword, setStaffDisabled, staffOperations, updateStaff } from '../../server/operations/staff'
import { changePassword, getAccount, signOutOthers, updateAccount } from '../../server/operations/staff/account'
import type { Role } from '../../shared/permissions'
import { mcpActor, testDatabase } from '../support/database'

type Person = Extract<Actor, { type: 'staff' }>
const PASSWORD = 'correct horse battery'
const NEXT = 'another long password'

let pool: pg.Pool
let db: Database
let run: RunOperation
let owner: Person
let editor: Person

beforeAll(async () => { ({ pool, db, run } = await testDatabase()) })
afterAll(() => pool.end())

const SYSTEM: Actor = { type: 'system', reason: 'test' }
async function person(name: string, role: Role): Promise<Person> {
  const { id } = await run(createStaff, { name, email: `${name}@example.com`, role, password: PASSWORD }, SYSTEM)
  return { type: 'staff', staffId: id, name, role }
}
const rowOf = async ({ staffId }: Person) => (await db.select().from(staff).where(eq(staff.id, staffId)))[0]!

beforeEach(async () => {
  await db.delete(sessions)
  await db.delete(mcpConnections)
  await db.delete(staff)
  owner = await person('owner', 'owner')
  editor = await person('editor', 'editor')
})

describe('managing staff', () => {
  it('is only for owners, and never for agents', async () => {
    const manager = await person('manager', 'manager')
    const calls = [
      [createStaff, { name: 'x', email: 'x@example.com', role: 'owner', password: PASSWORD }], [listStaff, {}],
      [updateStaff, { staff: editor.staffId, role: 'owner' }], [setStaffDisabled, { staff: owner.staffId, disabled: true }],
      [resetStaffPassword, { staff: owner.staffId, password: NEXT }],
    ] as const
    for (const actor of [manager, editor]) {
      for (const [operation, input] of calls) await expect(run(operation as typeof listStaff, input, actor), operation.name).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(staffOperations.map(({ risk }) => risk)).toEqual(staffOperations.map(() => 'never'))
    expect((await rowOf(owner)).disabledAt).toBeNull()
  })

  it('does not let anybody change their own role, close their own account or skip their own password', async () => {
    await person('second', 'owner')
    for (const attempt of [
      () => run(updateStaff, { staff: owner.staffId, role: 'editor' }, owner),
      () => run(setStaffDisabled, { staff: owner.staffId, disabled: true }, owner),
      () => run(resetStaffPassword, { staff: owner.staffId, password: NEXT }, owner),
    ]) await expect(attempt()).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'own_account' } })
    // Their name and email are theirs to change, also when the form sends the same role along.
    expect(await run(updateStaff, { staff: owner.staffId, name: 'New name', role: 'owner' }, owner)).toMatchObject({ name: 'New name', role: 'owner' })
  })

  it('always leaves one owner who can sign in', async () => {
    const reason = { code: 'conflict', details: { reason: 'last_owner' } }
    await expect(run(updateStaff, { staff: owner.staffId, role: 'editor' }, SYSTEM)).rejects.toMatchObject(reason)
    await expect(run(setStaffDisabled, { staff: owner.staffId, disabled: true }, SYSTEM)).rejects.toMatchObject(reason)
    // A closed owner does not count.
    const second = await person('second', 'owner')
    await run(setStaffDisabled, { staff: second.staffId, disabled: true }, owner)
    await expect(run(updateStaff, { staff: owner.staffId, role: 'editor' }, SYSTEM)).rejects.toMatchObject(reason)
  })

  it('leaves an owner when two owners remove each other at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const [a, b] = [await person(`a${round}`, 'owner'), await person(`b${round}`, 'owner')]
      const results = await Promise.allSettled([
        run(updateStaff, { staff: b.staffId, role: 'editor' }, a),
        round % 2 ? run(setStaffDisabled, { staff: a.staffId, disabled: true }, b) : run(updateStaff, { staff: a.staffId, role: 'editor' }, b),
      ])
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find(result => result.status === 'rejected')!.reason).toMatchObject({ code: 'forbidden' })
    }
  })

  it('takes the role away at once, also from an open session', async () => {
    const second = await person('second', 'owner')
    const token = await createSession(db, { id: second.staffId, name: 'second', role: 'owner' })
    await run(updateStaff, { staff: second.staffId, role: 'editor' }, owner)
    expect(await readSession(db, token)).toMatchObject({ role: 'editor' })
    await expect(run(updateStaff, { staff: owner.staffId, role: 'editor' }, second)).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('refuses an email that somebody has, in any letter case', async () => {
    for (const attempt of [
      () => run(createStaff, { name: 'x', email: 'OWNER@example.com', role: 'editor', password: PASSWORD }, owner),
      () => run(updateStaff, { staff: editor.staffId, email: 'Owner@Example.com' }, owner),
    ]) await expect(attempt()).rejects.toMatchObject({ details: { reason: 'email_taken' } })
  })

  it('signs a closed account out and ends its agents for good', async () => {
    const token = await createSession(db, { id: editor.staffId, name: 'editor', role: 'editor' })
    const reference = await db.transaction(tx => insertConnection(tx, { staffId: editor.staffId, kind: 'token', name: 'Agent', scopes: [], expiresAt: new Date(Date.now() + 1e6) }))
    expect(await run(setStaffDisabled, { staff: editor.staffId, disabled: true }, owner)).toMatchObject({ disabled: true, connectionsEnded: 1 })
    expect(await readSession(db, token)).toBeNull()
    await run(setStaffDisabled, { staff: editor.staffId, disabled: false }, owner)
    const [connection] = await db.select().from(mcpConnections).where(eq(mcpConnections.id, reference))
    expect(connection!.revokedAt).not.toBeNull()
  })

  it('gives a new password that ends every session and agent, and stays out of the audit log', async () => {
    const token = await createSession(db, { id: editor.staffId, name: 'editor', role: 'editor' })
    await db.transaction(tx => insertConnection(tx, { staffId: editor.staffId, kind: 'token', name: 'Agent', scopes: [], expiresAt: new Date(Date.now() + 1e6) }))
    expect(await run(resetStaffPassword, { staff: editor.staffId, password: NEXT }, owner)).toMatchObject({ sessionsEnded: 1, connectionsEnded: 1 })
    expect((await db.select().from(mcpConnections))[0]!.revokedAt).not.toBeNull()
    expect(await verifyPassword(NEXT, (await rowOf(editor)).passwordHash, { person: 'test' })).toBe(true)
    expect(await readSession(db, token)).toBeNull()
    const log = JSON.stringify(await db.select().from(auditLog).where(and(eq(auditLog.operation, 'staff.reset-password'))))
    expect(log).toContain('passwordReset')
    expect(log).not.toContain(NEXT)
    expect(log).not.toContain((await rowOf(editor)).passwordHash)
  })
})

describe('one\'s own account', () => {
  const signedIn = async (who: Person) => (await readSession(db, await createSession(db, { id: who.staffId, name: who.name, role: who.role }))) as Person

  it('is out of reach for agents and for nobody in particular', async () => {
    const agent = mcpActor(new Set(['account.manage']))
    await expect(run(getAccount, {}, agent)).rejects.toMatchObject({ code: 'not_available' })
    await expect(run(signOutOthers, {}, agent)).rejects.toMatchObject({ code: 'not_available' })
    await expect(run(changePassword, { current: PASSWORD, next: NEXT }, agent)).rejects.toMatchObject({ code: 'not_available' })
    await expect(run(updateAccount, { name: 'x' }, { type: 'visitor' })).rejects.toMatchObject({ code: 'unauthenticated' })
  })

  it('changes the password only for who knows the present one, and signs out the other sessions', async () => {
    const [here, there] = [await signedIn(editor), await signedIn(editor)]
    await expect(run(changePassword, { current: 'wrong', next: NEXT }, here)).rejects.toMatchObject({ details: { reason: 'wrong_password' } })
    expect(await run(changePassword, { current: PASSWORD, next: NEXT }, here)).toEqual({ sessionsEnded: 1, connectionsEnded: 0 })
    expect(await verifyPassword(NEXT, (await rowOf(editor)).passwordHash, { person: 'test' })).toBe(true)
    const left = await db.select().from(sessions).where(eq(sessions.staffId, editor.staffId))
    expect(left.map(({ tokenHash }) => tokenHash)).toEqual([here.session])
    expect(there.session).not.toBe(here.session)
  })

  it('ends the agents of who changes the password, unless asked not to', async () => {
    const here = await signedIn(editor)
    const connect = async (id: string, staffId: string) => db.insert(mcpConnections)
      .values({ id, staffId, kind: 'token', name: 'Agent', scopes: ['theme.read'], expiresAt: new Date(Date.now() + 86_400_000) })
    const active = async () => (await db.select().from(mcpConnections)).filter(row => !row.revokedAt).map(row => row.id).sort()
    await connect('C-MINE1', editor.staffId)
    await connect('C-MINE2', editor.staffId)
    await connect('C-OTHER', owner.staffId)
    expect(await run(changePassword, { current: PASSWORD, next: NEXT, endAgents: false }, here)).toMatchObject({ connectionsEnded: 0 })
    expect(await active()).toEqual(['C-MINE1', 'C-MINE2', 'C-OTHER'])
    expect(await run(changePassword, { current: NEXT, next: PASSWORD }, here)).toMatchObject({ connectionsEnded: 2 })
    expect(await active()).toEqual(['C-OTHER'])
  })

  it('does not undo a new password that an owner gave at the same moment', async () => {
    const here = await signedIn(editor)
    const late = await db.transaction(async (tx) => {
      await tx.update(staff).set({ passwordHash: 'from the owner' }).where(eq(staff.id, editor.staffId))
      // Reads the old password, finds it right, and then waits for the owner's change.
      const change = run(changePassword, { current: PASSWORD, next: NEXT }, here).then(() => 'changed', error => error.details.reason as string)
      await new Promise(resolve => setTimeout(resolve, 700))
      return { change }
    })
    expect(await late.change).toBe('password_replaced')
    expect((await rowOf(editor)).passwordHash).toBe('from the owner')
  })

  it('lets nobody keep others from signing in by changing a password over and over', async () => {
    const here = await signedIn(editor)
    const flood = Array.from({ length: 120 }, () => run(changePassword, { current: 'wrong', next: NEXT }, here).catch(error => error.code as string))
    const started = Date.now()
    await createLogin(db)({ email: 'who@example.com', password: 'nope', address: '198.51.100.9' }).catch(() => {})
    expect(Date.now() - started).toBeLessThan(5000)
    const codes = await Promise.all(flood)
    // Five at most are looked at, however many are sent at once.
    expect(codes.filter(code => code === 'invalid_input').length).toBeLessThanOrEqual(5)
    expect(codes.filter(code => code === 'rate_limited').length).toBeGreaterThanOrEqual(115)
  }, 30_000)

  it('stops guessing the present password', async () => {
    const guesses = []
    for (let index = 0; index < 6; index++) guesses.push(await run(changePassword, { current: `guess ${index}`, next: NEXT }, editor).catch(error => error.code))
    expect(guesses).toEqual([...Array<string>(5).fill('invalid_input'), 'rate_limited'])
  })

  it('shows the sessions without their secrets, and ends all but this one', async () => {
    const [here] = [await signedIn(editor), await signedIn(editor), await signedIn(owner)]
    const account = await run(getAccount, {}, here!)
    expect(account).toMatchObject({ email: 'editor@example.com', role: 'editor' })
    expect(account.sessions.map(({ current }) => current).sort()).toEqual([false, true])
    expect(JSON.stringify(account)).not.toContain(here!.session)
    expect(await run(signOutOthers, {}, here!)).toEqual({ sessionsEnded: 1 })
    expect(await db.select().from(sessions).where(eq(sessions.staffId, owner.staffId))).toHaveLength(1)
  })

  it('changes a name, and nothing else', async () => {
    await run(updateAccount, { name: ' Sara ' }, editor)
    expect(await rowOf(editor)).toMatchObject({ name: 'Sara', role: 'editor' })
    await expect(run(updateAccount, { name: 'Sara', role: 'owner' }, editor)).rejects.toMatchObject({ code: 'invalid_input' })
  })
})
