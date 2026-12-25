import { expect, it } from 'vitest'
import type { PaymentDriver } from '../../server/drivers/types'

/**
 * What every online payment driver must do. A driver's own test calls this with instances whose provider is
 * faked: `pays` settles every payment, `declines` none.
 */
export function paymentContract(make: { pays: () => PaymentDriver, declines: () => PaymentDriver, silent?: () => PaymentDriver }) {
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
    // It may also throw, or call it unclear: whoever started a payment with this amount has reason to doubt the answer.
    const statusOf = (payment: Parameters<PaymentDriver['verify']>[0]) => driver.verify(payment).then(result => result.status, () => 'unknown')
    expect(['failed', 'unclear', 'unknown']).toContain(await statusOf({ reference, amount: { ...amount, amount: 1 } }))
    expect(['failed', 'unknown']).toContain(await statusOf({ reference: 'made-up', amount }))

    const declining = make.declines()
    const declined = await declining.start(request)
    expect((await declining.verify({ reference: declined.reference, amount })).status).toBe('failed')
  })

  it('can look without taking the money, or never takes it in verify', async () => {
    const driver = make.pays()
    if (!driver.look) return
    const { reference } = await driver.start(request)
    for (let count = 0; count < 2; count++) expect(await driver.look({ reference, amount })).toEqual({ status: 'unconfirmed' })
    const result = await driver.verify({ reference, amount })
    expect(await driver.look({ reference, amount })).toEqual(result)
  })

  it.runIf(make.silent)('throws when the provider cannot be asked, and never calls that a failure', async () => {
    const { reference } = await make.pays().start(request)
    await expect(make.silent!().start(request)).rejects.toThrow()
    await expect(make.silent!().verify({ reference, amount })).rejects.toThrow()
  })
}

/** What a driver must do that has no provider: a person says whether the money is there. */
export function offlinePaymentContract(make: () => PaymentDriver) {
  it('sends the customer nowhere and never says by itself that an order is paid', async () => {
    const driver = make()
    expect(['transfer', 'on-delivery']).toContain(driver.flow)
    const amount = { amount: 1_250_000, currency: 'IRR' as const }
    const request = { order: 'O-1', amount, description: 'Order O-1', returnUrl: 'https://shop.example/return' }
    const [first, second] = [await driver.start(request), await driver.start(request)]
    expect([first.type, second.type]).toEqual(['offline', 'offline'])
    expect(first.reference).not.toBe(second.reference)
    expect(await driver.verify({ reference: first.reference, amount })).toEqual({ status: 'pending' })
  })
}
