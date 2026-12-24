import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLogin } from '../../server/auth/login'
import { hashPassword, verifyPassword } from '../../server/auth/password'
import { createSession, deleteSession, readSession } from '../../server/auth/sessions'
import { createSetup, isSetupOpen } from '../../server/auth/setup'
import type { Database } from '../../server/db/client'
import { auditLog, sessions, staff } from '../../server/db/schema'
import type { RunOperation } from '../../server/operations/runner'
import { createRateLimiter } from '../../server/security/rate-limit'
import { testDatabase } from '../support/database'

const PASSWORD = 'correct horse battery'
const TOKEN = 'a-setup-token-for-tests'
const account = { name: 'Owner', email: 'owner@example.com', password: PASSWORD }

let pool: pg.Pool
let db: Database
let run: RunOperation

beforeAll(async () => { ({ pool, db, run } = await testDatabase()) })
afterAll(() => pool.end())

describe('passwords', () => {
  it('are salted, and checked in either Unicode form', async () => {
    const hash = await hashPassword('caf\u00E9 long enough', { person: 'test' })
    expect(hash).not.toBe(await hashPassword('caf\u00E9 long enough', { person: 'test' }))
    expect(await verifyPassword('cafe\u0301 long enough', hash, { person: 'test' })).toBe(true)
    expect(await verifyPassword('cafe long enough', hash, { person: 'test' })).toBe(false)
  })

  it('all finish when many are checked at once', async () => {
    const hash = await hashPassword(PASSWORD, { person: 'test' })
    const results = await Promise.all(Array.from({ length: 7 }, (_, index) => verifyPassword(index % 2 ? 'wrong' : PASSWORD, hash, { person: `test ${index}` })))
    expect(results).toEqual([true, false, true, false, true, false, true])
  })
})

describe('setup', () => {
  it('needs the token, makes one owner even under a race, and closes for good', async () => {
    const setup = createSetup(db, run, TOKEN)
    expect(setup.generatedToken).toBeNull()
    expect(await isSetupOpen(db)).toBe(true)
    await expect(setup.complete({ token: 'wrong', account, address: 'a' })).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(setup.complete({ token: TOKEN, account: { ...account, password: 'short' }, address: 'a' })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await isSetupOpen(db)).toBe(true)

    const attempts = await Promise.allSettled(['x', 'y', 'z'].map(name =>
      setup.complete({ token: TOKEN, account: { ...account, email: `${name}@example.com` }, address: 'a' })))
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    for (const result of attempts) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'setup_closed' })
    }
    expect(await db.select().from(staff)).toHaveLength(1)

    // Not even an empty staff table or a restart with a new token opens it again.
    await db.delete(staff)
    await expect(createSetup(db, run, null).complete({ token: TOKEN, account, address: 'b' })).rejects.toMatchObject({ code: 'setup_closed' })
    expect(await isSetupOpen(db)).toBe(false)
  })

  it('makes a long random token when none is given, and limits guesses', async () => {
    const setup = createSetup(db, run, null)
    expect(setup.generatedToken).toMatch(/^[\w-]{32}$/)
    for (let attempt = 0; attempt < 10; attempt++) await setup.complete({ token: 'x', account, address: 'c' }).catch(() => {})
    await expect(setup.complete({ token: 'x', account, address: 'c' })).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('login and sessions', () => {
  let staffId: string
  beforeEach(async () => {
    await db.delete(staff)
    const [row] = await db.insert(staff).values({
      name: 'Owner', email: account.email, role: 'owner', passwordHash: await hashPassword(PASSWORD, { person: 'test' }),
    }).returning()
    staffId = row!.id
  })

  it('opens a session that is stored only as a hash and recorded', async () => {
    const token = await createLogin(db)({ email: ' OWNER@example.com ', password: PASSWORD, address: 'a' })
    expect(await readSession(db, token)).toEqual({ type: 'staff', staffId, name: 'Owner', role: 'owner', session: expect.any(String) })
    expect(JSON.stringify(await db.select().from(sessions))).not.toContain(token)
    const [row] = await db.select().from(auditLog).where(eq(auditLog.target, `staff/${staffId}`))
    expect(row).toMatchObject({ operation: 'session.create' })
    await deleteSession(db, token)
    expect(await readSession(db, token)).toBeNull()
  })

  it('answers the same for a wrong password, an unknown email and a disabled account', async () => {
    const login = createLogin(db)
    const wrong = await login({ email: account.email, password: 'nope', address: 'a' }).catch(error => error.toJSON())
    const unknown = await login({ email: 'who@example.com', password: PASSWORD, address: 'a' }).catch(error => error.toJSON())
    await db.update(staff).set({ disabledAt: new Date() })
    const disabled = await login({ email: account.email, password: PASSWORD, address: 'a' }).catch(error => error.toJSON())
    expect(wrong.code).toBe('unauthenticated')
    expect(unknown).toEqual(wrong)
    expect(disabled).toEqual(wrong)
  })

  it('counts every address of one IPv6 connection as one', async () => {
    const login = createLogin(db)
    for (let index = 0; index < 5; index++) await login({ email: account.email, password: 'nope', address: `2001:db8:1:2::${index}` }).catch(() => {})
    await expect(login({ email: account.email, password: PASSWORD, address: '2001:db8:1:2:ffff::9' })).rejects.toMatchObject({ code: 'rate_limited' })
    await expect(login({ email: account.email, password: PASSWORD, address: '2001:db8:1:3::1' })).resolves.toBeTypeOf('string')
  })

  it('lets staff in while strangers keep the queue for passwords full', async () => {
    const login = createLogin(db)
    // One provider's customer has many /64, and other strangers each have an address of their own.
    const flood = Array.from({ length: 120 }, (_, index) => login({
      email: `x${index}@example.com`, password: 'nope', address: index % 2 ? `2001:db8:9:${index}::1` : `203.0.113.${index}`,
    }).catch(error => [error.code, error.details?.reason]))
    const me = login({ email: account.email, password: PASSWORD, address: '198.51.100.7' })
    // Nobody has signed in from there, so a full queue may refuse it by chance. A few tries are enough.
    const token = await me.catch(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const result = await login({ email: account.email, password: PASSWORD, address: '198.51.100.7' }).catch(() => null)
        if (result) return result
      }
    })
    expect(token).toBeTypeOf('string')
    const outcomes = await Promise.all(flood)
    expect(outcomes.filter(([code, reason]) => code === 'rate_limited' && reason === 'busy').length).toBeGreaterThan(50)
    // From now on this network goes ahead of strangers.
    const more = Array.from({ length: 120 }, (_, index) => login({ email: `y${index}@example.com`, password: 'nope', address: `203.0.113.${index}` }).catch(() => {}))
    await expect(login({ email: account.email, password: PASSWORD, address: '198.51.100.7' })).resolves.toBeTypeOf('string')
    await Promise.all(more)
  }, 60_000)

  it('stops guesses from one address, also parallel ones, without locking out others', async () => {
    const login = createLogin(db)
    const guesses = await Promise.allSettled(Array.from({ length: 8 }, () => login({ email: account.email, password: 'nope', address: 'bad' })))
    const codes = guesses.map(result => result.status === 'rejected' && result.reason.code)
    expect(codes.filter(code => code === 'rate_limited')).toHaveLength(3)
    await expect(login({ email: account.email, password: PASSWORD, address: 'bad' })).rejects.toMatchObject({ code: 'rate_limited' })
    await expect(login({ email: account.email, password: PASSWORD, address: 'good' })).resolves.toBeTypeOf('string')
  })

  it('ends when expired, idle, disabled, and follows role changes', async () => {
    const token = await createSession(db, { id: staffId, name: 'Owner', role: 'owner' })
    await db.update(staff).set({ role: 'editor' })
    expect(await readSession(db, token)).toMatchObject({ role: 'editor' })

    const day = 24 * 60 * 60 * 1000
    await db.update(sessions).set({ lastSeenAt: new Date(Date.now() - 8 * day) })
    expect(await readSession(db, token)).toBeNull()
    await db.update(sessions).set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() - 1000) })
    expect(await readSession(db, token)).toBeNull()
    await db.update(sessions).set({ expiresAt: new Date(Date.now() + day) })
    expect(await readSession(db, token)).not.toBeNull()
    await db.update(staff).set({ disabledAt: new Date() })
    expect(await readSession(db, token)).toBeNull()
  })
})

describe('rate limiter', () => {
  it('opens again after the window and on reset', () => {
    let now = 0
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => now })
    expect([limiter.hit('a'), limiter.hit('a'), limiter.hit('a'), limiter.hit('b')]).toEqual([0, 0, 1, 0])
    now = 1000
    expect(limiter.hit('a')).toBe(0)
    limiter.hit('a')
    limiter.reset('a')
    expect(limiter.hit('a')).toBe(0)
  })
})
