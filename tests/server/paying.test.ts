import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditLog, driverSettings, jobs, orderEvents, orders, payments, secrets, variants } from '../../server/db/schema'
import { claimJob, enqueue, finishJob } from '../../server/jobs/queue'
import { createSecretBox } from '../../server/security/secret-box'
import { checkSelling } from '../../server/operations/selling'
import { retryDelay, runNextJob, startWorker } from '../../server/jobs/worker'
import { VISITOR } from '../../server/operations/actor'
import { adjustStock } from '../../server/operations/catalog/stock'
import { cancelOrder, checkOrderPayment, clearAttention, recordRefund, reopenOrder } from '../../server/operations/orders/manage'
import { countWaitingOrders, listOrders } from '../../server/operations/orders/read'
import { closeUnknownPayment, listUnknownPayments } from '../../server/operations/payments/unknown'
import { trackOrder } from '../../server/operations/orders/track'
import { beginPayment } from '../../server/operations/payments/settle'
import { checkPayment, returnedPayment, startPayment } from '../../server/payments'
import { parseReference } from '../../shared/references'
import { OWNER } from '../support/database'
import { testShop } from '../support/selling'
import type { Shop } from '../support/selling'
import { MERCHANT } from '../support/zarinpal'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let shop: Shop
beforeAll(async () => { shop = await testShop() })
afterAll(() => shop.close())

const SYSTEM = { type: 'system', reason: 'test' } as const

/** An order for `quantity` of a new product, up to the point where the customer is at the bank. */
async function atTheBank(stock = 5, quantity = 2) {
  const cup = await shop.product(stock)
  const { number, key } = await shop.place(await shop.basket([cup, quantity]))
  return { cup, number, key, ...await shop.pay(number) }
}
const paymentsOf = async (number: string) => (await shop.order(number)).payments
const idOf = async (number: string) => {
  const [row] = await shop.db.select({ id: payments.id }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).where(eq(orders.number, number)).orderBy(payments.createdAt)
  return row!.id
}
const events = async (number: string) => (await shop.order(number)).timeline.map(event => event.type)
const empty = (variant: string) => shop.run(adjustStock, { items: [{ variant, change: -5 }], reason: 'sold-elsewhere' }, OWNER)

describe('an online payment', () => {
  it('takes the goods once, however often and however many at once come back', async () => {
    const { cup, number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    const answers = await Promise.all(Array.from({ length: 8 }, () => returnedPayment(shop.services, token)))
    expect(answers).toEqual(Array(8).fill({ number, language: 'fa' }))
    await returnedPayment(shop.services, token)
    await shop.work()
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
    const order = await shop.order(number)
    expect(order).toMatchObject({ paymentState: 'paid', stock: 'taken', attention: [], paid: 2_500_000, endsAt: null, payments: [{ state: 'paid', transactionId: String(shop.bank.session(authority).ref) }] })
    expect(order.timeline.filter(event => event.type === 'paid')).toHaveLength(1)
    expect(await shop.db.$count(auditLog, sql`operation = 'payments.settle' and target = ${number}`)).toBe(1)
  })

  it('believes the provider and not the browser', async () => {
    const { cup, number, token } = await atTheBank()
    // The address says that it is paid, and is even right about the token. The bank says it is not.
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', payments: [{ state: 'waiting' }] })
    expect(await returnedPayment(shop.services, 'hojreh_payment_guess')).toBeNull()
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 2 })
  })

  it('does not count a payment of another amount', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    shop.bank.session(authority).amount = 10
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', payments: [{ state: 'waiting' }] })
    vi.restoreAllMocks()
  })

  it('cannot use one payment for two orders', async () => {
    const [cheap, dear] = [await atTheBank(5, 1), await atTheBank(5, 2)]
    shop.bank.pay(cheap.authority)
    await returnedPayment(shop.services, cheap.token)
    // The database refuses the reference of a paid payment for another one.
    await expect(shop.db.update(payments).set({ reference: cheap.authority }).where(eq(payments.id, await idOf(dear.number)))).rejects.toThrow()
    expect((await shop.order(dear.number)).paymentState).toBe('pending')
  })

  it('lets a customer try again after a refusal, and a second tap opens the same page', async () => {
    const { number, page, authority, token } = await atTheBank()
    expect(await startPayment(shop.services, number)).toBe(page)
    shop.bank.decline(authority)
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', payments: [{ state: 'failed' }] })
    const second = await shop.pay(number)
    expect(second.authority).not.toBe(authority)
    shop.bank.pay(second.authority)
    await returnedPayment(shop.services, second.token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', payments: [{ state: 'failed' }, { state: 'paid' }] })
    await expect(startPayment(shop.services, number)).rejects.toMatchObject({ details: { reason: 'not_payable' } })
  })

  it('opens one page when the button is pressed twice at the same moment', async () => {
    const cup = await shop.product(5)
    const { number } = await shop.place(await shop.basket([cup]))
    const results = await Promise.allSettled([startPayment(shop.services, number), startPayment(shop.services, number)])
    expect(results.filter(result => result.status === 'fulfilled').length).toBeGreaterThanOrEqual(1)
    expect(await paymentsOf(number)).toHaveLength(1)
  })

  it('takes the money once when a customer pays twice, and marks the order', async () => {
    const { number, authority, token } = await atTheBank()
    await shop.later(number, 2)
    const second = await shop.pay(number)
    for (const reference of [authority, second.authority]) shop.bank.pay(reference)
    await Promise.all([returnedPayment(shop.services, token), returnedPayment(shop.services, second.token)])
    await shop.run(checkOrderPayment, { order: number }, OWNER)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', attention: ['payment-unclear'], paid: 2_500_000 })
    expect([authority, second.authority].map(reference => shop.bank.session(reference).status).sort()).toEqual(['PAID', 'VERIFIED'])
    // Zarinpal gives the other one back.
    const open = [authority, second.authority].find(reference => shop.bank.session(reference).status === 'PAID')!
    shop.bank.session(open).status = 'REVERSED'
    expect(await shop.run(checkOrderPayment, { order: number }, OWNER)).toMatchObject({ answers: ['failed'], attention: [] })
  })

  it('marks an order whose money was taken twice after all', async () => {
    const { number, authority, token } = await atTheBank()
    await shop.later(number, 2)
    const second = await shop.pay(number)
    for (const reference of [authority, second.authority]) shop.bank.pay(reference)
    await returnedPayment(shop.services, token)
    shop.bank.session(second.authority).status = 'VERIFIED'
    await returnedPayment(shop.services, second.token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', attention: ['paid-twice'], paid: 5_000_000 })
    expect(await shop.run(recordRefund, { order: number, amount: 2_500_000, refundedBefore: 0 }, OWNER)).toMatchObject({ paymentState: 'paid', attention: [] })
  })
})

describe('a provider in trouble', () => {
  it('changes nothing while the answer is not known, and a job finds the payment later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { cup, number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    // The bank has confirmed it, but its answer never arrived.
    shop.bank.trouble.verify = ['lost']
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', payments: [{ state: 'waiting' }] })
    await shop.later(number, 6)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', attention: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
    vi.restoreAllMocks()
  })

  it('keeps the order when a payment cannot be started, says so, and lets the customer try again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { number } = await shop.place(await shop.basket([await shop.product(5)]))
    shop.bank.trouble.request = ['error', -11]
    for (let count = 0; count < 2; count++) await expect(startPayment(shop.services, number)).rejects.toMatchObject({ code: 'unavailable' })
    expect(JSON.stringify(log.mock.calls)).not.toContain(MERCHANT)
    log.mockRestore()
    const { authority, token } = await shop.pay(number)
    shop.bank.pay(authority)
    await returnedPayment(shop.services, token)
    expect((await shop.order(number)).paymentState).toBe('paid')
  })

  it('can finish a payment after staff turned the provider off', async () => {
    const { number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    await shop.db.update(driverSettings).set({ enabled: false }).where(eq(driverSettings.driver, 'zarinpal'))
    await returnedPayment(shop.services, token)
    await shop.db.update(driverSettings).set({ enabled: true }).where(eq(driverSettings.driver, 'zarinpal'))
    expect((await shop.order(number)).paymentState).toBe('paid')
  })
})

describe('a crash', () => {
  it('between the intent and the provider leaves no page to pay on, and the customer can start again', async () => {
    const { number } = await shop.place(await shop.basket([await shop.product(5)]))
    await shop.run(beginPayment, { order: number }, SYSTEM)
    await expect(startPayment(shop.services, number)).rejects.toMatchObject({ details: { reason: 'payment_starting' } })
    await shop.later(number, 6)
    await shop.work()
    expect(await paymentsOf(number)).toMatchObject([{ state: 'failed', failure: 'could not be started' }])
    expect((await shop.pay(number)).page).toContain('/pg/StartPay/')
  })

  it('after the bank confirmed and before this shop saved it loses no money', async () => {
    const { number, authority } = await atTheBank()
    shop.bank.pay(authority)
    const driver = (await shop.services.driver('zarinpal'))!
    const amount = { amount: 2_500_000, currency: 'IRR' as const }
    expect((await driver.verify({ reference: authority, amount })).status).toBe('paid')
    // Nothing was saved. The job asks again and is told 101.
    await shop.later(number, 6)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', stock: 'taken' })
  })

  it('of a worker gives its job to the next one, and the old one can no longer finish it', async () => {
    await enqueue(shop.db, 'baskets.clean', 'crash', {}, new Date('2020-01-01'))
    const first = (await claimJob(shop.db))!
    expect(first).toMatchObject({ type: 'baskets.clean', attempts: 1 })
    expect(await claimJob(shop.db)).toBeNull()
    const later = new Date(Date.now() + 121_000)
    const second = (await claimJob(shop.db, later))!
    expect(second).toMatchObject({ id: first.id, attempts: 2 })
    await finishJob(shop.db, first)
    expect(await shop.db.$count(jobs, eq(jobs.key, 'crash'))).toBe(1)
    await finishJob(shop.db, second)
    expect(await shop.db.$count(jobs, eq(jobs.key, 'crash'))).toBe(0)
  })
})

describe('jobs', () => {
  it('give each job to one worker, try again after a failure, and stop when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const old = new Date('2020-01-01')
    for (let index = 0; index < 20; index++) await enqueue(shop.db, 'baskets.clean', `many-${index}`, {}, old)
    await enqueue(shop.db, 'baskets.clean', 'many-0', {}, old)
    const seen: string[] = []
    const stop = startWorker(shop.db, async (job) => {
      seen.push(job.key)
      return undefined
    })
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(20))
    await stop()
    expect(seen.filter(key => key.startsWith('many-')).sort()).toEqual([...new Set(seen)].filter(key => key.startsWith('many-')).sort())

    await enqueue(shop.db, 'baskets.clean', 'fails', {}, old)
    await runNextJob(shop.db, () => Promise.reject(new Error('no')))
    const [row] = await shop.db.select().from(jobs).where(eq(jobs.key, 'fails'))
    expect(row).toMatchObject({ attempts: 1, lease: null })
    expect(row!.runAt.getTime()).toBeGreaterThan(Date.now())
    await shop.db.delete(jobs).where(eq(jobs.key, 'fails'))
    expect([1, 2, 3, 20].map(retryDelay)).toEqual([10_000, 20_000, 40_000, 3_600_000])
    vi.restoreAllMocks()
  })
})

describe('an order that is not paid', () => {
  it('ends after its time and gives the goods back, but not before', async () => {
    const cup = await shop.product(5)
    const { number } = await shop.place(await shop.basket([cup, 2]))
    await shop.later(number, 29)
    await shop.work()
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 2 })
    await shop.later(number, 2)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'void', fulfilment: 'cancelled', cancelReason: 'unpaid', stock: 'none', attention: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
    await expect(startPayment(shop.services, number)).rejects.toMatchObject({ details: { reason: 'not_payable' } })
  })

  it('is checked with the bank before the goods are released', async () => {
    const { cup, number, authority } = await atTheBank()
    // Paid, and the customer closed the browser. All jobs come late.
    shop.bank.pay(authority)
    await shop.db.delete(jobs).where(eq(jobs.type, 'payment.check'))
    await shop.later(number, 31)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', attention: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
  })

  it('waits a while for a customer who is still at the bank, then ends', async () => {
    const { cup, number, authority } = await atTheBank()
    await shop.later(number, 40)
    await shop.work()
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 2 })
    await shop.later(number, 60)
    await shop.work()
    // Many people just leave the page, so this is in sight and no warning.
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', attention: ['payment-open'] })
    const lists = await Promise.all((['attention', 'open'] as const).map(waiting => shop.run(listOrders, { waiting }, OWNER)))
    expect(lists.map(list => list.orders.some(row => row.number === number))).toEqual([false, true])
    expect(await shop.run(countWaitingOrders, {}, OWNER)).toMatchObject({ attention: lists[0]!.total, open: lists[1]!.total })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
    // The bank says at last that nothing was paid.
    shop.bank.decline(authority)
    await shop.later(number, 60)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'void', attention: [] })
  })

  it('is marked when the bank could not be asked for all that time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { number, authority } = await atTheBank()
    shop.bank.pay(authority)
    shop.bank.trouble.inquiry = Array(20).fill('error')
    await shop.later(number, 100)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', attention: ['payment-unclear'] })
    shop.bank.trouble.inquiry = []
    vi.restoreAllMocks()
    // The bank is back, and says that it was paid. The goods are still there.
    await shop.later(number, 60)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', attention: ['late-payment'] })
  })
})

describe('a payment that comes too late', () => {
  async function ended() {
    const order = await atTheBank()
    await shop.later(order.number, 100)
    await shop.work()
    expect((await shop.order(order.number)).fulfilment).toBe('cancelled')
    shop.bank.pay(order.authority)
    return order
  }

  it('brings the order back while the goods are there', async () => {
    const { cup, number, token } = await ended()
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', cancelReason: null, stock: 'taken', attention: ['late-payment'] })
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
    expect(await events(number)).toEqual(['placed', 'payment-started', 'ended-unpaid', 'paid', 'reopened'])
    await shop.run(clearAttention, { order: number, attention: 'late-payment' }, OWNER)
  })

  it('never sells goods that somebody else has now, and records the money', async () => {
    const { cup, number, token } = await ended()
    await shop.place(await shop.basket([cup, 4]))
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'cancelled', stock: 'none', paid: 2_500_000, attention: ['paid-without-stock'] })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 4 })
    await expect(shop.run(reopenOrder, { order: number }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
    await shop.run(adjustStock, { items: [{ variant: cup, change: 5 }], reason: 'received' }, OWNER)
    // Agreeing to wait for the goods closes the warning, and the order can still go on.
    await shop.run(clearAttention, { order: number, attention: 'paid-without-stock', resolution: 'agreed-with-customer', note: 'Waits for new goods' }, OWNER)
    expect(await shop.run(reopenOrder, { order: number }, OWNER)).toMatchObject({ fulfilment: 'new', attention: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 8, held: 4 })
    await expect(shop.run(reopenOrder, { order: number }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
  })

  it('is recorded when the product is gone altogether', async () => {
    const { cup, number, token } = await ended()
    await empty(cup)
    await shop.db.delete(variants).where(eq(variants.id, parseReference('V', cup)!))
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', attention: ['paid-without-stock'] })
  })

  it('does not bring back what staff cancelled: the money has to go back', async () => {
    const { cup, number, authority, token } = await atTheBank()
    expect(await shop.run(cancelOrder, { order: number }, OWNER)).toMatchObject({ attention: ['payment-open'] })
    shop.bank.pay(authority)
    const before = shop.bank.calls.length
    await returnedPayment(shop.services, token)
    // Nothing is taken for an order that does not want it: Zarinpal can still give it back by itself.
    expect(shop.bank.calls.slice(before).map(call => call.method)).toEqual(['inquiry'])
    expect(shop.bank.session(authority).status).toBe('PAID')
    expect(await shop.order(number)).toMatchObject({ paymentState: 'void', attention: ['payment-unclear'] })
    // It was taken nevertheless, such as by a check at the same moment as the cancelling.
    shop.bank.session(authority).status = 'VERIFIED'
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'cancelled', attention: ['refund-due'] })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
    expect(await shop.run(recordRefund, { order: number, amount: 2_500_000, refundedBefore: 0 }, OWNER)).toMatchObject({ paymentState: 'refunded', attention: [] })
  })
})

describe('money that nobody knows about', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('stays in sight for as long as the provider is away, also when staff cancelled', async () => {
    quiet()
    const { number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    // Taken, and the answer got lost.
    shop.bank.trouble.verify = ['lost']
    await returnedPayment(shop.services, token)
    expect(shop.bank.session(authority).status).toBe('VERIFIED')
    await shop.run(cancelOrder, { order: number }, OWNER)
    shop.bank.trouble.inquiry = Array(100).fill('error')
    for (const minutes of [60, 24 * 60, 48 * 60, 24 * 60, 24 * 60]) {
      await shop.later(number, minutes)
      await shop.work()
      expect(await shop.order(number)).toMatchObject({ paymentState: 'void', attention: ['payment-unclear'] })
    }
    expect(await shop.db.$count(jobs, eq(jobs.key, await idOf(number)))).toBe(1)
    shop.bank.trouble.inquiry = []
    await shop.later(number, 25 * 60)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', attention: ['refund-due'], paid: 2_500_000 })
    vi.restoreAllMocks()
  })

  it('is not forgotten when the shop stops asking, and staff can ask at any time', async () => {
    quiet()
    const { number, authority } = await atTheBank()
    shop.bank.trouble.inquiry = Array(100).fill('error')
    await shop.later(number, 100)
    await shop.work()
    await shop.later(number, 61 * 24 * 60)
    await shop.work()
    expect(await shop.db.$count(jobs, eq(jobs.key, await idOf(number)))).toBe(0)
    expect((await shop.order(number)).attention).toEqual(['payment-unclear'])
    expect(await shop.run(checkOrderPayment, { order: number }, OWNER)).toMatchObject({ answers: ['unclear'], attention: ['payment-unclear'] })
    shop.bank.trouble.inquiry = []
    shop.bank.session(authority).status = 'VERIFIED'
    expect(await shop.run(checkOrderPayment, { order: number }, OWNER)).toMatchObject({ answers: ['paid'], paymentState: 'paid', fulfilment: 'new', attention: ['late-payment'] })
    await expect(shop.run(checkOrderPayment, { order: number }, OWNER)).rejects.toMatchObject({ details: { reason: 'no_payment' } })
    vi.restoreAllMocks()
  })

  it('is found when a bank takes back its refusal hours later', async () => {
    const { number, authority, token } = await atTheBank()
    shop.bank.decline(authority)
    await returnedPayment(shop.services, token)
    await shop.later(number, 120)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', attention: [], payments: [{ state: 'failed' }] })
    shop.bank.pay(authority)
    await shop.later(number, 60)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', attention: ['late-payment'] })
  })

  it('does not go away because Zarinpal suddenly does not know the payment', async () => {
    quiet()
    const { number, token } = await atTheBank()
    for (const code of [-53, -54, -55]) {
      shop.bank.trouble.inquiry = [code]
      await returnedPayment(shop.services, token)
      expect(await shop.order(number)).toMatchObject({ payments: [{ state: 'waiting' }] })
    }
    vi.restoreAllMocks()
  })

  it('needs a stated outcome before the mark goes, and is reported if that was wrong', async () => {
    const { number, authority } = await atTheBank()
    await shop.run(cancelOrder, { order: number }, OWNER)
    await expect(shop.run(clearAttention, { order: number, attention: 'payment-open' }, OWNER)).rejects.toMatchObject({ details: { reason: 'money_open' } })
    expect(await shop.run(clearAttention, { order: number, attention: 'payment-open', resolution: 'nothing-was-paid' }, OWNER)).toMatchObject({ attention: [] })
    shop.bank.pay(authority)
    await shop.later(number, 24 * 60)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'void', attention: ['payment-unclear'], payment: { paidAtProvider: true } })
    expect(shop.bank.session(authority).status).toBe('PAID')
    // This time the bank has said that it was paid, so nobody can say that it was not.
    await expect(shop.run(clearAttention, { order: number, attention: 'payment-unclear', resolution: 'nothing-was-paid' }, OWNER)).rejects.toMatchObject({ details: { reason: 'paid_at_provider' } })
    expect(await shop.run(clearAttention, { order: number, attention: 'payment-unclear', resolution: 'provider-returned-it' }, OWNER)).toMatchObject({ attention: [] })
    // Settled with that knowledge, so it is not marked again and again.
    await shop.later(number, 24 * 60)
    await shop.work()
    expect((await shop.order(number)).attention).toEqual([])
  })

  it('is never called unpaid once the bank has said that it was paid', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { number, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    // The inquiry says PAID, and the verification "not paid".
    shop.bank.trouble.verify = Array(100).fill(-51)
    await returnedPayment(shop.services, token)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', payments: [{ state: 'waiting' }] })
    await shop.later(number, 100)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', attention: ['payment-unclear'] })
    // Whatever else it says after that contradicts it.
    for (const status of ['IN_BANK', 'FAILED'] as const) {
      shop.bank.session(authority).status = status
      await shop.run(checkOrderPayment, { order: number }, OWNER)
      expect((await shop.order(number)).attention, status).toEqual(['payment-unclear'])
    }
    shop.bank.session(authority).status = 'REVERSED'
    await shop.run(checkOrderPayment, { order: number }, OWNER)
    expect(await shop.order(number)).toMatchObject({ attention: [], payments: [{ state: 'failed' }] })
    shop.bank.trouble.verify = []
    vi.restoreAllMocks()
  })

  it('turns from open into a warning when the bank says after all that it was paid', async () => {
    const { number, authority } = await atTheBank()
    await shop.run(cancelOrder, { order: number }, OWNER)
    await shop.later(number, 4 * 24 * 60)
    await shop.work()
    expect((await shop.order(number)).attention).toEqual(['payment-open'])
    shop.bank.pay(authority)
    expect(await shop.run(checkOrderPayment, { order: number }, OWNER)).toMatchObject({ answers: ['unneeded'], attention: ['payment-unclear'] })
  })
})

describe('a shop whose secret key has changed', () => {
  it('goes on without that method, says so, and asks about its open payments once the key is back', async () => {
    const { number, authority } = await atTheBank()
    shop.bank.pay(authority)
    const [before] = await shop.db.select().from(secrets)
    const other = createSecretBox(Buffer.alloc(32, 99))
    await shop.db.update(secrets).set({ ciphertext: other.seal(before!.name, MERCHANT) })
    const check = await shop.run(checkSelling, {}, OWNER)
    expect(check.payments.map(method => method.id)).toEqual(['manual-transfer', 'cash-on-delivery'])
    expect(check.unreadable.map(method => method.id)).toEqual(['zarinpal'])

    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await enqueue(shop.db, 'payments.reconcile', 'daily', {}, new Date('2020-01-01'))
    await shop.work()
    expect(said.mock.calls.flat().join()).toMatch(/zarinpal is in use and cannot be asked/)
    await shop.later(number, 100)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', attention: ['payment-unclear'] })
    said.mockRestore()

    await shop.db.update(secrets).set({ ciphertext: before!.ciphertext })
    expect((await shop.run(checkSelling, {}, OWNER)).unreadable).toEqual([])
    expect(await shop.run(checkOrderPayment, { order: number }, OWNER)).toMatchObject({ answers: ['paid'], attention: ['late-payment'] })
    await shop.db.delete(jobs)
  })
})

describe('the provider\'s own list', () => {
  it('finds payments that the shop lost sight of, and shows those it does not know', async () => {
    const { number, authority } = await atTheBank()
    const other = await (await shop.services.driver('zarinpal'))!.start({ order: 'x', amount: { amount: 70_000, currency: 'IRR' }, description: 'x', returnUrl: 'https://other.example/back?secret=1' })
    for (const reference of [authority, other.reference]) shop.bank.pay(reference)
    await shop.db.delete(jobs)
    await shop.db.update(payments).set({ state: 'failed' }).where(eq(payments.id, await idOf(number)))
    for (let day = 0; day < 2; day++) {
      await enqueue(shop.db, 'payments.reconcile', 'daily', {}, new Date('2020-01-01'))
      await shop.work()
    }
    expect((await shop.order(number)).paymentState).toBe('paid')
    const { payments: unknown } = await shop.run(listUnknownPayments, {}, OWNER)
    expect(unknown.filter(item => item.reference === other.reference)).toMatchObject([{ driver: 'zarinpal', amount: 70_000, site: 'https://other.example' }])
    const { unknownPayments: before } = await shop.run(countWaitingOrders, {}, OWNER)
    await shop.run(closeUnknownPayment, { id: unknown.find(item => item.reference === other.reference)!.id, note: 'The old shop' }, OWNER)
    expect(await shop.run(countWaitingOrders, {}, OWNER)).toMatchObject({ unknownPayments: before - 1 })
    await shop.db.delete(jobs)
  })
})

describe('what stays inside', () => {
  it('shows no reference, address or token of a payment to staff, customers or the audit log', async () => {
    const { number, key, authority, token } = await atTheBank()
    shop.bank.pay(authority)
    await checkPayment(shop.services, await idOf(number))
    const seen = JSON.stringify([
      await shop.order(number), await shop.run(trackOrder, { number, key, language: 'en' }, VISITOR),
      await shop.db.select().from(auditLog), await shop.db.select().from(orderEvents), await shop.db.select().from(jobs),
    ])
    for (const secret of [authority, token, MERCHANT]) expect(seen).not.toContain(secret)
    expect(JSON.stringify(await shop.db.select().from(payments))).not.toContain(token)
  })
})
