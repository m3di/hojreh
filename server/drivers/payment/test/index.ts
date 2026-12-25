import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { defineDriver } from '../../define'

/**
 * Pretends to be a payment provider so checkout can be tried without money. The outcome is a setting
 * and never comes from the browser. The reference carries the amount, because there is no provider to ask.
 */
export const testPayment = defineDriver({
  kind: 'payment',
  id: 'test',
  name: { fa: 'پرداخت آزمایشی', en: 'Test payment' },
  capabilities: ['refund'],
  testOnly: true,
  settings: z.strictObject({
    outcome: z.enum(['paid', 'pending', 'failed']).default('paid').describe('How every test payment ends'),
  }),
  create({ outcome }) {
    return {
      async start({ amount, returnUrl }) {
        const reference = `test-${amount.amount}-${randomUUID()}`
        const url = new URL(returnUrl)
        url.searchParams.set('reference', reference)
        return { type: 'redirect', url: url.href, reference }
      },
      async verify({ reference, amount }) {
        const started = /^test-(\d+)-[0-9a-f-]{36}$/.exec(reference)
        if (!started) return { status: 'failed', reason: 'unknown reference' }
        if (Number(started[1]) !== amount.amount) return { status: 'failed', reason: 'amount does not match' }
        if (outcome === 'paid') return { status: 'paid', transactionId: `tx-${reference}` }
        return outcome === 'pending' ? { status: 'pending' } : { status: 'failed', reason: 'declined by the test setting' }
      },
      async refund({ transactionId }) {
        return { refundId: `refund-${transactionId}` }
      },
    }
  },
})
