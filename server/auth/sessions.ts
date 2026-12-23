import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, isNull, lt } from 'drizzle-orm'
import type { Role } from '../../shared/permissions'
import type { Database } from '../db/client'
import { sessions, staff } from '../db/schema'
import type { Actor } from '../operations/actor'
import { writeAudit } from '../operations/runner'

const DAY = 24 * 60 * 60 * 1000
export const SESSION_DAYS = 30
const IDLE_DAYS = 7
/** Saves a write on every request. */
const TOUCH_EVERY = 5 * 60 * 1000

export type StaffActor = Extract<Actor, { type: 'staff' }>

/** Only the hash is stored, so a copy of the database holds no usable session. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Sessions are the identity that operations rely on, so they are managed here and not by an operation.
 * Signing in is still recorded in the audit log.
 */
export async function createSession(db: Database, account: { id: string, name: string, role: Role }): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  await db.transaction(async (tx) => {
    await tx.delete(sessions).where(lt(sessions.expiresAt, new Date(now)))
    await tx.insert(sessions).values({
      tokenHash: hashToken(token), staffId: account.id, expiresAt: new Date(now + SESSION_DAYS * DAY),
    })
    const actor: Actor = { type: 'staff', staffId: account.id, name: account.name, role: account.role }
    await writeAudit(tx, 'session.create', actor, [{ target: `staff/${account.id}` }])
  })
  return token
}

/** The staff member behind a session cookie, with their role as it is now. */
export async function readSession(db: Database, token: string): Promise<StaffActor | null> {
  const tokenHash = hashToken(token)
  const now = Date.now()
  const [row] = await db
    .select({ staffId: staff.id, name: staff.name, role: staff.role, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(staff, eq(staff.id, sessions.staffId))
    .where(and(
      eq(sessions.tokenHash, tokenHash),
      gt(sessions.expiresAt, new Date(now)),
      gt(sessions.lastSeenAt, new Date(now - IDLE_DAYS * DAY)),
      isNull(staff.disabledAt),
    ))
  if (!row) return null
  if (now - row.lastSeenAt.getTime() > TOUCH_EVERY) {
    await db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.tokenHash, tokenHash))
  }
  return { type: 'staff', staffId: row.staffId, name: row.name, role: row.role }
}

export async function deleteSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))
}
