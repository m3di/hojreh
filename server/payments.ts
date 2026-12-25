import { and, eq, inArray, like } from 'drizzle-orm'
import type { Database } from './db/client'
import { driverSettings, orders, payments, secrets } from './db/schema'
import { drivers, secretName } from './drivers/registry'
import type { PaymentDriver, PaymentLook } from './drivers/types'
import { enqueue } from './jobs/queue'
import type { JobHandler } from './jobs/worker'
import type { Actor } from './operations/actor'
import { OperationError } from './operations/errors'
import { cleanBaskets } from './operations/orders/basket'
import { beginPayment, claimPayment, endHold, flagUnclear, reconcilePayments, settlePayment, startedPayment } from './operations/payments/settle'
import { toOperationError } from './operations/runner'
import type { RunOperation } from './operations/runner'
import { hashToken } from './security/tokens'

/** What the steps of a payment need. The running server has one set; tests bring their own. */
export interface PaymentServices {
  db: Database
  run: RunOperation
  url: string
  driver(id: string, options?: { evenDisabled?: boolean }): Promise<PaymentDriver | null>
}

const SYSTEM: Actor = { type: 'system', reason: 'payments' }
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** How long after the hold a provider may stay silent, or a customer at the bank, before the goods are released anyway. */
const PATIENCE = 60 * MINUTE
const DAY = 24 * HOUR
/**
 * Without a definite answer for this long, the order is marked for staff and the provider is asked once a day. Providers
 * do not promise when they give unconfirmed money back, so nothing here relies on it.
 */
const UNCLEAR_AFTER = 3 * DAY
/** After this only staff ask, with `orders.check-payment`. The mark stays. */
const LAST_CHECK = 60 * DAY
/** A refusal is asked about again for this long: a bank can correct itself. */
const FAILED_CHECKS = 12 * HOUR

/**
 * Starts an online payment and returns the page to send the customer to. Three steps, so that no transaction is open
 * while the provider is asked: the intent is stored, the provider is asked, its reference is stored. Only then does
 * the customer get the page, so after a crash at any point there is no payment that nobody knows about.
 */
export async function startPayment({ run, driver, url }: PaymentServices, order: string): Promise<string> {
  const begun = await run(beginPayment, { order }, SYSTEM)
  if (begun.type === 'open') return begun.url
  const { payment, amount, token } = begun
  try {
    const provider = await driver(begun.driver)
    if (!provider) throw new Error(`The payment driver ${begun.driver} is not ready`)
    const started = await provider.start({ order, amount, description: order, returnUrl: `${url}/api/payments/return/${token}` })
    if (started.type !== 'redirect') throw new Error(`The payment driver ${begun.driver} has no page to pay on`)
    await run(startedPayment, { payment, reference: started.reference, url: started.url }, SYSTEM)
    return started.url
  }
  catch (error) {
    if (!(error instanceof OperationError)) toOperationError(error, 'payment start')
    // Nobody got a page to pay on, so nothing can come of it.
    await run(settlePayment, { payment, result: { status: 'failed', reason: 'could not be started' } }, SYSTEM)
    throw new OperationError('unavailable', 'The payment could not be started. Try again.', { reason: 'payment_unavailable' })
  }
}

/** `unclear`: the provider could not be asked, or contradicts itself. `unneeded`: paid there, and not confirmed. */
export type Checked = 'paid' | 'failed' | 'waiting' | 'unneeded' | 'unclear'

/**
 * Asks the provider what became of a payment and applies the answer. Safe to call at any time and by several at once.
 * Money is only taken for an order that still wants it. Otherwise the provider is asked without confirming anything.
 */
export async function checkPayment({ db, run, driver }: PaymentServices, id: string, now = new Date()): Promise<Checked> {
  const [payment] = await db.select().from(payments).where(eq(payments.id, id))
  if (!payment) return 'failed'
  if (payment.state === 'paid') return 'paid'
  if (!payment.reference) {
    // The server stopped before the provider answered. The customer never got a page to pay on.
    if (payment.state === 'starting' && now.getTime() - payment.createdAt.getTime() < 2 * MINUTE) return 'waiting'
    return (await run(settlePayment, { payment: id, result: { status: 'failed', reason: 'could not be started' } }, SYSTEM)).state
  }
  let result: PaymentLook
  try {
    const provider = await driver(payment.driver, { evenDisabled: true })
    if (!provider) throw new Error(`The payment driver ${payment.driver} is not ready`)
    const { confirm } = await run(claimPayment, { payment: id }, SYSTEM)
    // The amount is the one stored before the payment started. Nothing that a browser sent is used.
    const asked = { reference: payment.reference, amount: { amount: payment.amount, currency: payment.currency } }
    result = confirm || !provider.look ? await provider.verify(asked) : await provider.look(asked)
  }
  catch (error) {
    toOperationError(error, 'payment check')
    return 'unclear'
  }
  // The log keeps the reason also when the payment is confirmed later.
  if (result.status === 'unclear') console.warn(`[payments] ${id} is paid at ${payment.driver} and not confirmed: ${result.reason}`)
  return (await run(settlePayment, { payment: id, result }, SYSTEM)).state
}

/** The customer came back, or somebody pretends so: either way the provider is asked. Null when there is no such payment. */
export async function returnedPayment(services: PaymentServices, token: string) {
  const [found] = await services.db.select({ id: payments.id, number: orders.number, language: orders.language })
    .from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).where(eq(payments.returnTokenHash, hashToken(token)))
  if (!found) return null
  // Nobody should wait minutes for a provider that was only slow: the job asks again soon.
  if (await checkPayment(services, found.id) === 'unclear') await enqueue(services.db, 'payment.check', found.id, { payment: found.id }, new Date(Date.now() + 15_000))
  return { number: found.number, language: found.language }
}

/** Asks about a payment and says when to ask again. Undefined when there is a definite end, or a mark that staff see. */
async function followPayment(services: PaymentServices, id: string, now: Date): Promise<Date | undefined> {
  const state = await checkPayment(services, id, now)
  const [payment] = await services.db.select().from(payments).where(eq(payments.id, id))
  if (!payment || state === 'paid') return
  const age = now.getTime() - payment.createdAt.getTime()
  const open = payment.state === 'waiting'
  if (open && age > UNCLEAR_AFTER) await services.run(flagUnclear, { payment: id }, SYSTEM)
  // Refused, or never started. One that a person closed is still looked at, in case that was wrong.
  if (!open && !payment.closedAt && (!payment.reference || (age > FAILED_CHECKS && state !== 'unclear'))) return
  if (age > LAST_CHECK) return
  // Every five minutes at first, then less and less often.
  return new Date(now.getTime() + (age > UNCLEAR_AFTER ? DAY : Math.min(Math.max(5 * MINUTE, age / 3), 6 * HOUR)))
}

/** Whether the owner has set this driver up, or an order still has an open payment there. */
async function isInUse(db: Database, driver: string): Promise<boolean> {
  return await db.$count(secrets, like(secrets.name, `${secretName({ kind: 'payment', id: driver }, '')}%`)) > 0
    || await db.$count(driverSettings, and(eq(driverSettings.kind, 'payment'), eq(driverSettings.driver, driver), driverSettings.enabled)) > 0
    || await db.$count(payments, and(eq(payments.driver, driver), eq(payments.state, 'waiting'))) > 0
}

/** Looks for payments that were made and never confirmed, at every provider that can list them. */
async function reconcile(services: PaymentServices) {
  for (const { kind, id } of drivers) {
    if (kind !== 'payment') continue
    const provider = await services.driver(id, { evenDisabled: true })
    if (!provider && await isInUse(services.db, id)) {
      console.error(`[payments] ${id} is in use and cannot be asked for unconfirmed payments: its settings are not complete, or HOJREH_SECRET_KEY has changed and its secrets cannot be read.`)
    }
    if (!provider?.listUnconfirmed) continue
    const { complete, payments: list } = await provider.listUnconfirmed()
    if (!complete) console.warn(`[payments] ${id} lists only its latest unconfirmed payments, and there may be more.`)
    await services.run(reconcilePayments, { driver: id, payments: list }, SYSTEM)
  }
}

/** The jobs of this release. */
export function paymentJobs(services: PaymentServices): JobHandler {
  return async (job, now) => {
    switch (job.type) {
      case 'payment.check': return followPayment(services, job.payload.payment, now)
      case 'payments.reconcile':
        await reconcile(services)
        return new Date(now.getTime() + DAY)
      case 'order.end-hold': {
        const { order } = job.payload
        const [row] = await services.db.select({ holdUntil: orders.holdUntil }).from(orders).where(eq(orders.id, order))
        if (!row?.holdUntil) return
        if (row.holdUntil > now) return row.holdUntil
        const open = await services.db.select({ id: payments.id }).from(payments)
          .where(and(eq(payments.orderId, order), eq(payments.flow, 'online'), inArray(payments.state, ['starting', 'waiting'])))
        for (const { id } of open) await checkPayment(services, id, now)
        const force = now.getTime() - row.holdUntil.getTime() > PATIENCE
        const ended = await services.run(endHold, { order, force }, SYSTEM)
        return ended.type === 'later' ? ended.at : ended.type === 'open' ? new Date(now.getTime() + 3 * MINUTE) : undefined
      }
      case 'baskets.clean':
        await services.run(cleanBaskets, {}, SYSTEM)
        return new Date(now.getTime() + HOUR)
    }
  }
}
