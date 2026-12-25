import { and, eq, gt, sql } from 'drizzle-orm'
import type { Database, Transaction } from '../db/client'
import type { AlertKind } from '../../shared/alerts'
import { jobs } from '../db/schema'
import type { AlertData } from '../db/schema'

/** Every kind of job with what it needs. References only: rows can stay for a while, so no names, phones or addresses. */
export interface JobPayloads {
  /** Asks the provider about a payment until it is settled. */
  'payment.check': { payment: string }
  /** Looks for payments at the providers that the shop does not know about. */
  'payments.reconcile': Record<string, never>
  /** Looks at an unpaid order when the time for paying is over. */
  'order.end-hold': { order: number }
  /** Deletes baskets that nobody came back to. */
  'baskets.clean': Record<string, never>
  /** Tells staff about something that happened `at` this time. */
  'alert.deliver': { event: string, kinds: AlertKind[], data: AlertData, at: string }
  /** Looks whether somebody has opened a link for connecting a chat, while it is valid. */
  'alert.connect': { link: string }
}

export type JobType = keyof JobPayloads

export type Job = { [Type in JobType]: { type: Type, key: string, payload: JobPayloads[Type], attempts: number, createdAt: Date } }[JobType]

/** A crashed worker's job is taken over after this. Longer than any handler takes: providers are given up on after 10 seconds. */
const LEASE_SECONDS = 120

/**
 * Queues work in the transaction of the change that needs it, so that both happen or neither. The same `type` and
 * `key` are queued once; asking again only makes it run sooner.
 */
export async function enqueue<Type extends JobType>(
  db: Database | Transaction, type: Type, key: string, payload: JobPayloads[Type], runAt: Date,
): Promise<void> {
  await db.insert(jobs).values({ type, key, payload, runAt }).onConflictDoUpdate({
    target: [jobs.type, jobs.key],
    set: { runAt: sql`least(${jobs.runAt}, excluded.run_at)` },
  })
}

type Claimed = Job & { id: number, lease: string }

/** Takes the next job that is due, or null. Several workers never get the same one. */
export async function claimJob(db: Database, now = new Date()): Promise<Claimed | null> {
  const due = sql`select id from jobs where run_at <= ${now} and (leased_until is null or leased_until <= ${now})
    order by run_at, id limit 1 for update skip locked`
  const [row] = await db.update(jobs).set({
    lease: sql`gen_random_uuid()`, leasedUntil: new Date(now.getTime() + LEASE_SECONDS * 1000), attempts: sql`${jobs.attempts} + 1`,
  }).where(sql`${jobs.id} = (${due})`).returning()
  return row ? row as unknown as Claimed : null
}

// A worker that lost its lease changes nothing: somebody else has the job now.
const mine = (job: Claimed) => and(eq(jobs.id, job.id), eq(jobs.lease, job.lease))

export const finishJob = (db: Database, job: Claimed) => db.delete(jobs).where(mine(job))

/** Lets waiting jobs of a type go on at once, such as when what they waited for has been repaired. */
export const wakeJobs = (db: Database | Transaction, type: JobType, now: Date) =>
  db.update(jobs).set({ runAt: now }).where(and(eq(jobs.type, type), gt(jobs.runAt, now)))

/** Puts the job back. `attempts` starts again when it went well and simply has to go on later. */
export const postponeJob = (db: Database, job: Claimed, runAt: Date, options: { wentWell: boolean }) =>
  db.update(jobs).set({ runAt, lease: null, leasedUntil: null, ...options.wentWell && { attempts: 0 } }).where(mine(job))
