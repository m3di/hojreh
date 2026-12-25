import { and, eq, isNull, lte, or } from 'drizzle-orm'
import type { AlertProblem } from '../../shared/alerts'
import type { Database, Transaction } from '../db/client'
import { alertChannels, alertRecipients, driverSettings } from '../db/schema'
import { MessagingError } from '../drivers/types'
import type { MessagingDriver } from '../drivers/types'
import { wakeJobs } from '../jobs/queue'
import type { RunOperation } from '../operations/runner'

/** The messenger that alerts go through. The tables name it in each row, so that a second one can stand beside it. */
export const CHANNEL = 'telegram'

export interface AlertServices {
  db: Database
  run: RunOperation
  /** Public origin of the shop, for links to the panel. */
  url: string
  driver(id: string): Promise<MessagingDriver | null>
}

const SECOND = 1000
const MINUTE = 60 * SECOND
/** Longer than one turn with its slowest request. */
const TURN_MS = 60 * SECOND
const LONGEST_PAUSE = 15 * MINUTE

export type Channel = typeof alertChannels.$inferSelect

export async function isSwitchedOn(db: Database | Transaction): Promise<boolean> {
  const [row] = await db.select({ enabled: driverSettings.enabled }).from(driverSettings)
    .where(and(eq(driverSettings.kind, 'messaging'), eq(driverSettings.driver, CHANNEL)))
  return row?.enabled ?? false
}

/**
 * Gives this worker the messenger for itself, or says when to ask again. So a slow messenger holds up one worker at most and the
 * others go on with payments, and no two workers send the same message. `evenPaused` is for looking whether somebody connects.
 */
export async function takeTurn(db: Database, now: Date, options: { evenPaused?: boolean } = {}): Promise<{ channel: Channel } | { again: Date }> {
  const mine = eq(alertChannels.driver, CHANNEL)
  await db.insert(alertChannels).values({ driver: CHANNEL }).onConflictDoNothing()
  const [channel] = await db.update(alertChannels).set({ busyUntil: new Date(now.getTime() + TURN_MS) }).where(and(
    mine, or(isNull(alertChannels.busyUntil), lte(alertChannels.busyUntil, now)),
    options.evenPaused ? undefined : or(isNull(alertChannels.pausedUntil), lte(alertChannels.pausedUntil, now)),
  )).returning()
  if (channel) return { channel }
  const [row] = await db.select().from(alertChannels).where(mine)
  return { again: new Date(Math.max(options.evenPaused ? 0 : row?.pausedUntil?.getTime() ?? 0, now.getTime() + 5 * SECOND)) }
}

export const endTurn = (db: Database, { busyUntil }: Channel) =>
  db.update(alertChannels).set({ busyUntil: null }).where(and(eq(alertChannels.driver, CHANNEL), eq(alertChannels.busyUntil, busyUntil!)))

/** The messenger has answered as it should. If it did not before, what waits goes on at once. A pause that it asked for itself stays. */
export async function wentWell(db: Database | Transaction, now: Date, change: Partial<Channel> = {}): Promise<void> {
  const [row] = await db.select({ problem: alertChannels.problem }).from(alertChannels).where(eq(alertChannels.driver, CHANNEL)).for('update')
  await db.update(alertChannels).set({ failures: 0, problem: null, problemSince: null, ...row?.problem && { pausedUntil: null }, ...change }).where(eq(alertChannels.driver, CHANNEL))
  if (row?.problem) await wakeJobs(db, 'alert.deliver', now)
}

/** Remembers for the panel what is wrong, since when, and logs it once. */
export async function noteProblem(db: Database | Transaction, problem: AlertProblem, now: Date, change: Partial<Channel> = {}): Promise<void> {
  const [row] = await db.select().from(alertChannels).where(eq(alertChannels.driver, CHANNEL)).for('update')
  if (row?.problem !== problem) console.warn(`[alerts] ${CHANNEL}: ${problem}`)
  await db.update(alertChannels).set({ problem, problemSince: row?.problem === problem ? row.problemSince : now, ...change }).where(eq(alertChannels.driver, CHANNEL))
}

/** 10 seconds, 20, 40 … up to a quarter of an hour. */
export const pauseAfter = (failures: number) => Math.min(10 * SECOND * 2 ** Math.min(failures - 1, 20), LONGEST_PAUSE)

/**
 * Nothing goes out until then, or as long as the messenger asks for. Returns the time. Also when it asks because of one chat:
 * Telegram's answer has only the seconds, and does not say whether the chat or the bot has sent too much.
 */
export async function pauseSending(db: Database, channel: Channel, error: MessagingError, now: Date): Promise<Date> {
  const asked = error.details.retryAfterSeconds
  const failures = asked === undefined ? channel.failures + 1 : channel.failures
  const wait = asked === undefined ? pauseAfter(failures) : (asked + 1) * SECOND
  const pausedUntil = new Date(now.getTime() + wait)
  if (error.kind === 'slow-down' || error.kind === 'gone' || error.kind === 'refused') await db.update(alertChannels).set({ pausedUntil, failures: 0, problem: null, problemSince: null }).where(eq(alertChannels.driver, CHANNEL))
  else await noteProblem(db, error.kind, now, { pausedUntil, failures })
  return pausedUntil
}

/** What is stored about a chat that works. */
export const REACHABLE = { unreachableAt: null, refusedSince: null, refusals: 0, pausedUntil: null } satisfies Partial<typeof alertRecipients.$inferInsert>

/** Only this chat waits, and staff see it. What waits for it stays, because a closed topic, for one, may be opened again. */
export async function noteRefusal(db: Database | Transaction, { id, refusals, refusedSince }: typeof alertRecipients.$inferSelect, now: Date): Promise<void> {
  if (!refusedSince) console.warn(`[alerts] ${CHANNEL}: chat ${id} refuses messages`)
  await db.update(alertRecipients).set({ refusals: refusals + 1, refusedSince: refusedSince ?? now, pausedUntil: new Date(now.getTime() + pauseAfter(refusals + 1)) })
    .where(eq(alertRecipients.id, id))
}

/** Anything unexpected is a mistake of ours. It is thrown on, so that it is logged as one. */
export function asMessagingError(error: unknown): MessagingError {
  if (error instanceof MessagingError) return error
  throw error
}
