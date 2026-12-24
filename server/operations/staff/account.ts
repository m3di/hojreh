import { and, desc, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { secretField } from '../../../shared/private-fields'
import { hashPassword, verifyPassword } from '../../auth/password'
import { sessions, staff } from '../../db/schema'
import { createRateLimiter } from '../../security/rate-limit'
import type { Actor } from '../actor'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'

/** What people do with their own account. Each works only on whoever is signed in, so none takes an account as input. */
const own = { permission: 'account.manage', risk: 'never' } as const

type SignedIn = Extract<Actor, { type: 'staff' }>

function signedIn(ctx: OperationContext): SignedIn {
  if (ctx.actor.type !== 'staff') throw new OperationError('forbidden', 'Only a signed-in person has an account')
  return ctx.actor
}

async function ownRow(ctx: OperationContext) {
  const [row] = await ctx.db.select().from(staff).where(eq(staff.id, signedIn(ctx).staffId))
  if (!row) throw new OperationError('not_found', 'This account no longer exists')
  return row
}

/** Every session of a person, or all but the one that is asking. Returns how many ended. */
export async function endSessions(ctx: OperationContext, staffId: string, except?: string): Promise<number> {
  const ended = await ctx.db.delete(sessions)
    .where(and(eq(sessions.staffId, staffId), except ? ne(sessions.tokenHash, except) : undefined))
    .returning({ staffId: sessions.staffId })
  return ended.length
}

export const getAccount = defineOperation({
  ...own,
  name: 'account.get',
  description: 'One\'s own name, email, role and sessions.',
  kind: 'read',
  input: noInput,
  async run(ctx) {
    const { name, email, role } = await ownRow(ctx)
    const { staffId, session } = signedIn(ctx)
    const rows = await ctx.db.select().from(sessions).where(eq(sessions.staffId, staffId)).orderBy(desc(sessions.lastSeenAt))
    return {
      name, email, role,
      sessions: rows.map(row => ({ current: row.tokenHash === session, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt })),
    }
  },
})

export const updateAccount = defineOperation({
  ...own,
  name: 'account.update',
  description: 'Changes one\'s own name, as others see it beside changes.',
  kind: 'write',
  input: z.strictObject({ name: z.string().trim().min(1).max(100) }),
  async run(ctx, { name }) {
    const before = await ownRow(ctx)
    await ctx.db.update(staff).set({ name }).where(eq(staff.id, before.id))
    ctx.audit({ target: `staff/${before.id}`, before: { name: before.name }, after: { name } })
    return { name }
  },
})

/** Somebody at an unlocked screen has the session, but must not be able to guess the password with it. */
const attempts = createRateLimiter({ limit: 5, windowMs: 15 * 60 * 1000 })

export const changePassword = defineOperation({
  ...own,
  name: 'account.change-password',
  description: 'Replaces one\'s own password and signs out all other sessions.',
  kind: 'write',
  input: z.strictObject({
    current: secretField('The present password', { max: 200 }),
    next: secretField('At least 12 characters', { min: 12, max: 200 }),
  }),
  // Slow on purpose, and needs no database.
  prepare: (_ctx, { next }) => hashPassword(next),
  async run(ctx, { current }, passwordHash) {
    const { staffId, session } = signedIn(ctx)
    const wait = attempts.hit(staffId)
    if (wait) throw new OperationError('rate_limited', 'Too many attempts', { retryAfterSeconds: wait })
    const row = await ownRow(ctx)
    if (!await verifyPassword(current, row.passwordHash)) {
      throw new OperationError('invalid_input', 'The present password is wrong', { reason: 'wrong_password' })
    }
    attempts.reset(staffId)
    // Only the password that was checked. An owner may have replaced it since, and theirs must win.
    const changed = await ctx.db.update(staff).set({ passwordHash })
      .where(and(eq(staff.id, staffId), eq(staff.passwordHash, row.passwordHash))).returning({ id: staff.id })
    if (!changed.length) throw new OperationError('conflict', 'The password was changed in the meantime', { reason: 'password_replaced' })
    const sessionsEnded = await endSessions(ctx, staffId, session)
    ctx.audit({ target: `staff/${staffId}`, after: { passwordChanged: true, sessionsEnded } })
    return { sessionsEnded }
  },
})

export const signOutOthers = defineOperation({
  ...own,
  name: 'account.sign-out-others',
  description: 'Ends one\'s own sessions on other devices. The one that asks stays.',
  kind: 'write',
  input: noInput,
  async run(ctx) {
    const { staffId, session } = signedIn(ctx)
    if (!session) throw new OperationError('forbidden', 'This needs a session to keep')
    const sessionsEnded = await endSessions(ctx, staffId, session)
    ctx.audit({ target: `staff/${staffId}`, after: { sessionsEnded } })
    return { sessionsEnded }
  },
})

export const accountOperations = [getAccount, updateAccount, changePassword, signOutOthers] as const
