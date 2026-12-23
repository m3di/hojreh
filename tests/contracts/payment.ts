import { expect, it } from 'vitest'
import type { PaymentDriver } from '../../server/drivers/types'

/**
 * What every payment driver must do. A driver's own test calls this with instances whose provider is
 * faked: `pays` settles every payment, `declines` none.
 */
export function paymentContract(make: { pays: () => PaymentDriver, declines: () => PaymentDriver }) {
  const amount = { amount: 1_250_000, currency: 'IRR' as const }
  const request = { order: 'O-1', amount, description: 'Order O-1', returnUrl: 'https://shop.example/return?order=O-1' }

  it('starts with a reference that is new each time', async () => {
    const driver = make.pays()
    const first = await driver.start(request)
    const second = await driver.start(request)
    expect(first.reference).not.toBe('')
    expect(second.reference).not.toBe(first.reference)
    if (first.type === 'redirect') expect(URL.canParse(first.url)).toBe(true)
  })

  it('gives the same answer every time a payment is verified', async () => {
    const driver = make.pays()
    const { reference } = await driver.start(request)
    const result = await driver.verify({ reference, amount })
    expect(result.status).toBe('paid')
    expect(await driver.verify({ reference, amount })).toEqual(result)
  })

  it('does not accept a different amount, a declined payment or an unknown reference', async () => {
    const driver = make.pays()
    const { reference } = await driver.start(request)
    expect((await driver.verify({ reference, amount: { ...amount, amount: 1 } })).status).toBe('failed')
    expect((await driver.verify({ reference: 'made-up', amount })).status).toBe('failed')

    const declining = make.declines()
    const declined = await declining.start(request)
    expect((await declining.verify({ reference: declined.reference, amount })).status).toBe('failed')
  })
}
