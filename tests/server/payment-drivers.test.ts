import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../server/config'
import { driverSettings } from '../../server/db/schema'
import { cashOnDelivery } from '../../server/drivers/payment/cash-on-delivery'
import { manualTransfer } from '../../server/drivers/payment/manual-transfer'
import { zarinpal } from '../../server/drivers/payment/zarinpal'
import { loadDriver } from '../../server/drivers/registry'
import type { PaymentDriver } from '../../server/drivers/types'
import { configureDriver } from '../../server/operations/drivers'
import { createSecretBox } from '../../server/security/secret-box'
import { offlinePaymentContract, paymentContract } from '../contracts/payment'
import { OWNER, testDatabase } from '../support/database'
import { MERCHANT, startZarinpal } from '../support/zarinpal'

const secretBox = createSecretBox(Buffer.alloc(32, 7))
const runtime = { url: 'https://shop.example', uploadsDir: '/tmp', testDrivers: false }
vi.mock('../../server/runtime', () => ({ getSecretBox: () => secretBox, getDriverRuntime: () => runtime }))

let bank: Awaited<ReturnType<typeof startZarinpal>>
beforeAll(async () => { bank = await startZarinpal() })
afterAll(() => bank.stop())

const make = (url = bank.url) => zarinpal.create({ merchantId: MERCHANT, sandbox: false }, { ...runtime, zarinpalUrl: url }) as PaymentDriver
const amount = { amount: 1_250_000, currency: 'IRR' as const }
const request = { order: 'O-23456789', amount, description: 'O-23456789', returnUrl: 'https://shop.example/return' }

/** Lets the customer at the bank decide as soon as the payment starts. */
const deciding = (decide: 'pay' | 'decline'): PaymentDriver => {
  const driver = make()
  return {
    ...driver,
    async start(value) {
      const started = await driver.start(value)
      bank[decide](started.reference)
      return started
    },
  }
}

describe('Zarinpal', () => {
  paymentContract({ pays: () => deciding('pay'), declines: () => deciding('decline'), silent: () => make('http://127.0.0.1:9') })

  it('says that amounts are in rials, and that money waits for this shop\'s confirmation', async () => {
    const started = await make().start(request)
    expect(started).toMatchObject({ type: 'redirect', url: `${bank.url}/pg/StartPay/${started.reference}` })
    expect(bank.calls.at(-1)).toEqual({ method: 'request', body: {
      merchant_id: MERCHANT, amount: 1_250_000, currency: 'IRR', description: 'O-23456789', callback_url: 'https://shop.example/return',
      metadata: { auto_verify: false, order_id: 'O-23456789' },
    } })
  })

  it('asks Zarinpal itself, or its sandbox, unless a test says otherwise', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ data: { code: 100, authority: 'S0000000000000000001' }, errors: [] }))
    for (const [sandbox, host] of [[false, 'payment'], [true, 'sandbox']] as const) {
      const driver = zarinpal.create({ merchantId: MERCHANT, sandbox }, runtime)
      expect(await driver.start(request)).toMatchObject({ url: `https://${host}.zarinpal.com/pg/StartPay/S0000000000000000001` })
      expect(fetching.mock.lastCall![0]).toBe(`https://${host}.zarinpal.com/pg/v4/payment/request.json`)
    }
    fetching.mockRestore()
  })

  it('waits while the customer is at the bank, without verifying', async () => {
    const driver = make()
    const { reference } = await driver.start(request)
    const before = bank.calls.length
    expect(await driver.verify({ reference, amount })).toEqual({ status: 'pending' })
    expect(bank.calls.slice(before).map(call => call.method)).toEqual(['inquiry'])
  })

  it('finds a payment again whose confirmation got lost: code 101 is paid too', async () => {
    const driver = deciding('pay')
    const { reference } = await driver.start(request)
    bank.trouble.verify = ['lost']
    expect(await driver.verify({ reference, amount })).toMatchObject({ status: 'unclear', reason: expect.stringContaining('no usable answer to verify') })
    expect(bank.session(reference).status).toBe('VERIFIED')
    expect(await driver.verify({ reference, amount })).toEqual({ status: 'paid', transactionId: String(bank.session(reference).ref) })
  })

  it('tells what Zarinpal refused from what is not known', async () => {
    const driver = deciding('pay')
    const { reference } = await driver.start(request)
    bank.trouble.inquiry = [-51]
    expect(await driver.verify({ reference, amount })).toEqual({ status: 'failed', reason: 'not paid' })
    // This shop started it with this amount. So these, the wrong key, too many calls, a fault at Zarinpal, or no JSON say
    // nothing about the customer, who may well have paid.
    for (const trouble of [-54, -55, -10, -12, 'garbage', 'error'] as const) {
      bank.trouble.inquiry = [trouble]
      await expect(driver.verify({ reference, amount }), `${trouble}`).rejects.toThrow(/^Zarinpal/)
    }
    // It has said by now that the customer paid, so not even "not paid" (-51) is an end.
    for (const trouble of [-51, -50, -53, -52, -9, 'error', 'garbage'] as const) {
      bank.trouble.verify = [trouble]
      expect(await driver.verify({ reference, amount }), `${trouble}`).toMatchObject({ status: 'unclear', reason: expect.stringMatching(/^Zarinpal/) })
    }
    expect((await driver.verify({ reference, amount })).status).toBe('paid')
  })

  it('does not start without a proper answer, and never says the merchant code', async () => {
    const driver = make()
    for (const trouble of ['error', 'garbage', 'lost', -9, -11] as const) {
      bank.trouble.request = [trouble]
      const error = await driver.start(request).catch(caught => caught as Error)
      expect(error).toBeInstanceOf(Error)
      expect(String((error as Error).stack)).not.toContain(MERCHANT)
    }
  })
})

describe('Zarinpal\'s sandbox', () => {
  it('is refused on a real shop, however it was turned on', async () => {
    const { db, pool, run } = await testDatabase()
    const configure = (patch: object, enabled = true) => run(configureDriver, { kind: 'payment', id: 'zarinpal', enabled, patch }, OWNER)
    const load = (testDrivers: boolean) => loadDriver(db, 'payment', 'zarinpal', { secretBox, runtime: { ...runtime, testDrivers }, evenDisabled: true })
    await expect(configure({ merchantId: MERCHANT, sandbox: true })).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'test_only' } })
    await configure({ merchantId: MERCHANT })
    expect(await load(false)).not.toBeNull()
    await expect(configure({ sandbox: true })).rejects.toMatchObject({ details: { reason: 'test_only' } })
    await db.update(driverSettings).set({ settings: { sandbox: true } })
    expect(await load(false)).toBeNull()
    expect(await load(true)).not.toBeNull()
    await pool.end()
  })
})

describe('bank transfer', () => {
  const settings = { holder: 'Sample Shop', card: '6037990000000006', instructions: { en: 'Keep the receipt.' } }
  offlinePaymentContract(() => manualTransfer.create(settings, runtime) as PaymentDriver)

  it('reads numbers as people write them and needs one of them', () => {
    expect(manualTransfer.settings.parse({ holder: 'Shop', card: '۶۰۳۷-۹۹۰۰ 0000 ۰۰۰۶' }).card).toBe('6037990000000006')
    expect(manualTransfer.settings.safeParse({ holder: 'Shop' }).success).toBe(false)
  })
})

describe('payment on delivery', () => {
  offlinePaymentContract(() => cashOnDelivery.create({ maximum: undefined }, runtime) as PaymentDriver)
})

describe('the driver that only pretends', () => {
  it('is refused on a real shop, also when it was enabled before', async () => {
    const { db, pool, run } = await testDatabase()
    const configure = () => run(configureDriver, { kind: 'payment', id: 'test', enabled: true }, OWNER)
    const load = (testDrivers: boolean) => loadDriver(db, 'payment', 'test', { secretBox, runtime: { ...runtime, testDrivers } })
    await expect(configure()).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'test_only' } })
    await db.insert(driverSettings).values({ kind: 'payment', driver: 'test', enabled: true, settings: {} })
    expect(await load(false)).toBeNull()
    expect(await load(true)).not.toBeNull()
    runtime.testDrivers = true
    await configure()
    runtime.testDrivers = false
    await pool.end()

    const env = { DATABASE_URL: 'x', HOJREH_URL: 'https://shop.example', HOJREH_SECRET_KEY: Buffer.alloc(32).toString('base64') }
    expect(loadConfig(env, { dev: false }).testPayments).toBe(false)
    expect(loadConfig({ ...env, HOJREH_TEST_PAYMENTS: 'true' }, { dev: false }).testPayments).toBe(true)
    expect(() => loadConfig({ ...env, HOJREH_TEST_ZARINPAL_URL: 'http://127.0.0.1:9' }, { dev: false })).toThrow('needs HOJREH_TEST_PAYMENTS')
    expect(() => loadConfig({ ...env, HOJREH_TEST_ZARINPAL_URL: 'https://evil.example' }, { dev: false })).toThrow('must be http://127.0.0.1')
  })
})
