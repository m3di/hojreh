import { and, arrayOverlaps, asc, desc, eq, gt, inArray, isNull, lte, min, or } from 'drizzle-orm'
import type { Database, Transaction } from '../db/client'
import { alertRecipients, alerts } from '../db/schema'
import type { MessagingDriver } from '../drivers/types'
import { MessagingError } from '../drivers/types'
import type { JobPayloads } from '../jobs/queue'
import { asMessagingError, CHANNEL, endTurn, isSwitchedOn, noteRefusal, pauseSending, REACHABLE, takeTurn, wentWell } from './channel'
import type { AlertServices, Channel } from './channel'
import { composeAlerts } from './text'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
/** After this nobody needs the message any more. The panel has everything. */
export const ALERT_LIFE = 24 * HOUR
/** One turn ends after this, so that a crashed worker's turn is over when the next one begins. */
const TURN_WORK = 30 * 1000
/** More than this at once become one message. */
const SINGLE = 5
const AGAIN = 5 * 1000

const isOpen = inArray(alerts.state, ['waiting', 'sending'])

/**
 * Tells staff about one event, and about everything else that waits. Returns when to go on, or nothing once this event is dealt with.
 * It runs again until then, so each step can be repeated. Once the server is `stopping`, no other message is begun.
 */
export async function deliverAlert(services: AlertServices, { event, kinds, data, at }: JobPayloads['alert.deliver'], now: Date, stopping?: AbortSignal): Promise<Date | undefined> {
  const { db } = services
  if (!await isSwitchedOn(db)) {
    // Off means that nobody wants to hear of it, not that it comes later.
    await db.update(alerts).set({ state: 'dropped' }).where(isOpen)
    return
  }
  const happened = new Date(at)
  if (now.getTime() - happened.getTime() < ALERT_LIFE) {
    // Whoever connects later is not told about earlier things.
    const people = await db.select().from(alertRecipients).where(and(
      eq(alertRecipients.driver, CHANNEL), isNull(alertRecipients.unreachableAt), arrayOverlaps(alertRecipients.kinds, kinds), lte(alertRecipients.connectedAt, happened),
    ))
    if (people.length) {
      await db.insert(alerts).values(people.map(person => ({
        recipientId: person.id, event, kind: kinds.find(kind => person.kinds.includes(kind))!, data, at: happened,
      }))).onConflictDoNothing()
    }
  }
  const again = await sendWaiting(services, now, stopping)
  const left = await db.$count(alerts, and(eq(alerts.event, event), isOpen))
  return left ? again ?? new Date(now.getTime() + AGAIN) : undefined
}

/** Sends what waits, one message after the other. Returns when to try again, if it had to stop. */
async function sendWaiting(services: AlertServices, start: Date, stopping?: AbortSignal): Promise<Date | undefined> {
  const { db } = services
  const began = performance.now()
  const clock = () => new Date(start.getTime() + performance.now() - began)
  const turn = await takeTurn(db, start)
  if ('again' in turn) return turn.again
  try {
    await db.update(alerts).set({ state: 'expired' }).where(and(isOpen, lte(alerts.at, new Date(start.getTime() - ALERT_LIFE))))
    // Only one worker sends, so whatever still says `sending` was left by one that crashed. It may have arrived or not. Staff
    // rather read about an order twice than never, and the message says that it may be a repeat.
    await db.update(alerts).set({ state: 'waiting', maybeSent: true }).where(eq(alerts.state, 'sending'))
    const driver = await services.driver(CHANNEL)
    if (!driver) return await pauseSending(db, turn.channel, new MessagingError('not-ready', 'The settings cannot be read'), clock())
    // The request that runs when the server stops ends by itself within the driver's time limit, which is far shorter than the
    // time a container gets to stop. Cutting it off would only leave a message of which nobody knows whether it arrived.
    while (performance.now() - began < TURN_WORK && !stopping?.aborted) {
      const next = await sendNext(services, driver, turn.channel, clock)
      if (next === 'none') return
      if (next !== 'done') return next
    }
    return clock()
  }
  finally {
    await endTurn(db, turn.channel)
  }
}

async function sendNext({ db, url }: AlertServices, driver: MessagingDriver, channel: Channel, clock: () => Date): Promise<'done' | 'none' | Date> {
  const [first] = await db.select({ recipient: alertRecipients }).from(alerts).innerJoin(alertRecipients, eq(alertRecipients.id, alerts.recipientId))
    .where(and(eq(alerts.state, 'waiting'), or(isNull(alertRecipients.pausedUntil), lte(alertRecipients.pausedUntil, clock())))).orderBy(asc(alerts.at), asc(alerts.id)).limit(1)
  if (!first) {
    const [paused] = await db.select({ until: min(alertRecipients.pausedUntil) }).from(alerts).innerJoin(alertRecipients, eq(alertRecipients.id, alerts.recipientId))
      .where(and(eq(alerts.state, 'waiting'), gt(alertRecipients.pausedUntil, clock())))
    return paused?.until ?? 'none'
  }
  const { recipient } = first
  const mark = (rows: { id: number }[], change: Partial<typeof alerts.$inferInsert>) =>
    db.update(alerts).set(change).where(inArray(alerts.id, rows.map(row => row.id)))
  const waiting = await db.select().from(alerts).where(and(eq(alerts.recipientId, recipient.id), eq(alerts.state, 'waiting'))).orderBy(asc(alerts.at), asc(alerts.id)).limit(1000)
  const wanted = waiting.filter(row => recipient.kinds.includes(row.kind))
  const unwanted = waiting.filter(row => !wanted.includes(row))
  if (unwanted.length) await mark(unwanted, { state: 'dropped' })
  if (!wanted.length) return 'done'

  if (recipient.target === 'group' && driver.groupPerMinute) {
    const recent = await db.selectDistinct({ at: alerts.sentAt }).from(alerts)
      .where(and(eq(alerts.recipientId, recipient.id), gt(alerts.sentAt, new Date(clock().getTime() - MINUTE)))).orderBy(desc(alerts.sentAt)).limit(driver.groupPerMinute)
    if (recent.length === driver.groupPerMinute) {
      // The others go on. What waits meanwhile becomes one message.
      await db.update(alertRecipients).set({ pausedUntil: new Date(recent.at(-1)!.at!.getTime() + MINUTE) }).where(eq(alertRecipients.id, recipient.id))
      return 'done'
    }
  }

  // After a long silence one message sums it up, instead of a flood of old ones.
  const late = wanted.filter(row => clock().getTime() - row.at.getTime() > HOUR)
  const rows = wanted.length > SINGLE || late.length > 1 ? wanted : wanted.slice(0, 1)
  const text = await composeAlerts(db, url, rows, recipient, clock(), driver.maxText)
  if (!text) {
    await mark(rows, { state: 'dropped' })
    return 'done'
  }
  await mark(rows, { state: 'sending' })
  try {
    const { status } = await driver.send({
      to: recipient.address, text, urgent: rows.some(row => row.kind !== 'stock'), expiresAt: new Date(Math.max(...rows.map(row => row.at.getTime())) + ALERT_LIFE),
    })
    if (status === 'expired' || status === 'failed') {
      await mark(rows, { state: status })
      return 'done'
    }
  }
  catch (thrown) {
    const error = asMessagingError(thrown)
    if (error.kind === 'gone' && error.details.movedTo && error.details.movedTo !== recipient.address) {
      if (await moveRecipient(db, recipient.id, error.details.movedTo)) await mark(rows, { state: 'waiting' })
      return 'done'
    }
    if (error.kind === 'gone' || error.kind === 'refused') {
      // That was about this chat. The messenger itself works.
      await wentWell(db, clock())
      channel.failures = 0
    }
    if (error.kind === 'gone') {
      await db.update(alertRecipients).set({ ...REACHABLE, unreachableAt: clock() }).where(eq(alertRecipients.id, recipient.id))
      await db.update(alerts).set({ state: 'failed' }).where(and(eq(alerts.recipientId, recipient.id), isOpen))
      return 'done'
    }
    if (error.kind === 'refused') {
      await mark(rows, { state: 'waiting' })
      await noteRefusal(db, recipient, clock())
      return 'done'
    }
    await mark(rows, { state: 'waiting', ...error.details.maybeSent && { maybeSent: true } })
    return await pauseSending(db, channel, error, clock())
  }
  await mark(rows, { state: 'sent', sentAt: clock() })
  if (recipient.refusedSince) await db.update(alertRecipients).set(REACHABLE).where(eq(alertRecipients.id, recipient.id))
  await wentWell(db, clock(), { deliveredAt: clock() })
  channel.failures = 0
  return 'done'
}

/** A group got another address. False when that one is connected too: then one of the two is enough. */
export async function moveRecipient(db: Database | Transaction, id: number, address: string): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const [other] = await tx.select({ id: alertRecipients.id }).from(alertRecipients).where(and(eq(alertRecipients.driver, CHANNEL), eq(alertRecipients.address, address))).for('update')
    if (other && other.id !== id) {
      await tx.delete(alertRecipients).where(eq(alertRecipients.id, id))
      return false
    }
    await tx.update(alertRecipients).set({ address, ...REACHABLE }).where(eq(alertRecipients.id, id))
    return true
  })
}
