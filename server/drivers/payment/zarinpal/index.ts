import { z } from 'zod'
import { secretField } from '../../../../shared/private-fields'
import type { Money } from '../../../../shared/money'
import { defineDriver } from '../../define'
import type { PaymentResult } from '../../types'

const TIMEOUT = 10_000
const MAX_ANSWER = 64 * 1024

/**
 * What Zarinpal says about a payment that was not made, when asked where it stands. Everything else means "not known": this shop started the payment
 * with this reference and amount, so "unknown reference" (-54, -55), "another merchant" (-53) or "another amount" (-50)
 * says that something is wrong, such as a changed merchant code, and not that the customer has not paid.
 */
const FAILURES: Record<number, string> = { [-51]: 'not paid' }

interface Answer {
  /** 100, 101 or one of Zarinpal's negative codes. Null when there was none. */
  code: number | null
  data: Record<string, unknown>
}

/** Zarinpal writes codes as numbers and texts, and errors as an object, a list, or messages by field with the code among them. */
function readAnswer(body: unknown): Answer {
  const { data, errors } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const own = (typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {}) as Record<string, unknown>
  const number = (value: unknown) => /^-?\d{1,4}$/.test(String(value ?? '')) ? Number(value) : null
  const search = (value: unknown): number | null => {
    if (typeof value !== 'object' || value === null) return null
    const direct = number((value as Record<string, unknown>).code)
    if (direct !== null) return direct
    for (const inner of Object.values(value)) {
      const found = Array.isArray(value) && typeof inner !== 'object' ? number(inner) : search(inner)
      if (found !== null) return found
    }
    return null
  }
  // An error wins over whatever else the answer says.
  return { code: search(errors) ?? number(own.code), data: own }
}

/**
 * Zarinpal, version 4 of its API, as documented at https://www.zarinpal.com/docs/paymentGateway/ (read in December
 * 2026). Amounts are sent in rials and say so with `currency`: a terminal's own default could be tomans.
 * `auto_verify` is off, so money should only be taken once this shop confirms it. What the documentation leaves open is
 * listed in docs/drivers.md.
 */
export const zarinpal = defineDriver({
  kind: 'payment',
  id: 'zarinpal',
  name: { fa: 'پرداخت آنلاین (زرین‌پال)', en: 'Pay online (Zarinpal)' },
  capabilities: [],
  settings: z.strictObject({
    merchantId: secretField('Merchant code from the Zarinpal panel: 36 characters', { min: 36, max: 36 }),
    sandbox: z.boolean().default(false).describe('Use Zarinpal\'s test system. No money moves, and orders still count as paid'),
  }),
  isTest: ({ sandbox }, { zarinpalUrl }) => sandbox || !!zarinpalUrl,
  create({ merchantId, sandbox }, { zarinpalUrl }) {
    const base = zarinpalUrl ?? `https://${sandbox ? 'sandbox' : 'payment'}.zarinpal.com`

    async function call(method: 'request' | 'inquiry' | 'verify' | 'unVerified', body: object): Promise<Answer> {
      let status = 0
      try {
        const response = await fetch(`${base}/pg/v4/payment/${method}.json`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'accept': 'application/json' },
          body: JSON.stringify({ merchant_id: merchantId, ...body }),
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT),
        })
        status = response.status
        const text = await response.text()
        if (text.length > MAX_ANSWER) throw new Error('too long')
        return readAnswer(JSON.parse(text))
      }
      catch {
        // Without the cause, which can quote the request and with it the merchant code.
        throw new Error(`Zarinpal gave no usable answer to ${method} (${status || 'no connection'})`)
      }
    }

    /** Where the payment stands. Asking changes nothing. */
    async function inquire(reference: string): Promise<'pending' | 'paid' | 'verified' | { reason: string, returned?: boolean }> {
      const { code, data } = await call('inquiry', { authority: reference })
      switch (data.status) {
        case 'IN_BANK': return 'pending'
        case 'PAID': return 'paid'
        case 'VERIFIED': return 'verified'
        case 'FAILED': return { reason: 'not paid' }
        case 'REVERSED': return { reason: 'given back to the customer', returned: true }
      }
      if (code !== null && FAILURES[code]) return { reason: FAILURES[code] }
      throw new Error(`Zarinpal answered an inquiry with code ${code} and an unknown status`)
    }

    /**
     * Takes the money, or finds that it was taken before (101). Zarinpal has just said that the customer paid, so nothing
     * else is an end, not even "not paid" (-51): that contradicts it.
     */
    async function confirm({ reference, amount }: { reference: string, amount: Money }): Promise<PaymentResult> {
      // The amount is always in rials here. Zarinpal compares it with what was paid.
      try {
        const { code, data } = await call('verify', { amount: amount.amount, authority: reference })
        if (code === 100 || code === 101) return { status: 'paid', transactionId: String(data.ref_id ?? 'unknown') }
        return { status: 'unclear', reason: `Zarinpal answered a verification with code ${code}` }
      }
      catch (error) {
        return { status: 'unclear', reason: (error as Error).message }
      }
    }

    return {
      flow: 'online',
      // Error -41: at most 100,000,000 tomans.
      maxAmount: 1_000_000_000,
      async start({ order, amount, description, returnUrl }) {
        const { code, data } = await call('request', {
          amount: amount.amount,
          currency: amount.currency,
          description,
          callback_url: returnUrl,
          metadata: { auto_verify: false, order_id: order },
        })
        if (code !== 100) throw new Error(`Zarinpal refused the payment with code ${code}`)
        const reference = data.authority
        // It becomes part of an address.
        if (typeof reference !== 'string' || !/^[\w-]{10,100}$/.test(reference)) throw new Error('Zarinpal sent no usable authority')
        return { type: 'redirect', url: `${base}/pg/StartPay/${reference}`, reference }
      },
      async verify(payment) {
        // Only a paid session may be verified, and only this tells one that is still at the bank from one that failed.
        const found = await inquire(payment.reference)
        if (found === 'pending') return { status: 'pending' }
        return typeof found === 'object' ? { status: 'failed', ...found } : confirm(payment)
      },
      async look(payment) {
        const found = await inquire(payment.reference)
        if (found === 'pending') return { status: 'pending' }
        if (found === 'paid') return { status: 'unconfirmed' }
        // Taken before, so confirming again only tells the number of the transaction.
        return typeof found === 'object' ? { status: 'failed', ...found } : confirm(payment)
      },
      async listUnconfirmed() {
        const { code, data } = await call('unVerified', {})
        if (code !== 100) throw new Error(`Zarinpal answered the list of unconfirmed payments with code ${code}`)
        // The documentation calls it a text and shows a list.
        const list: unknown = typeof data.authorities === 'string' ? JSON.parse(data.authorities) : data.authorities ?? []
        if (!Array.isArray(list)) throw new Error('Zarinpal sent no usable list of unconfirmed payments')
        const payments = list.flatMap((item: Record<string, unknown> | null) => {
          const reference = item?.authority
          if (typeof reference !== 'string' || !/^[\w-]{10,100}$/.test(reference)) return []
          const site = String(item?.callback_url ?? '')
          return [{ reference, amount: Number.isSafeInteger(item?.amount) ? item!.amount as number : null, site: URL.canParse(site) ? new URL(site).origin : null }]
        })
        // At most the last 100, says the documentation.
        return { complete: list.length < 100, payments }
      },
    }
  },
})
