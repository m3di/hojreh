import { normalizeDigits } from './digits'

/**
 * Payment and fulfilment are separate: an order can be paid and cancelled, or sent and not yet paid.
 * - `pending`: waiting for an online payment or a transfer
 * - `on-delivery`: to be collected when it arrives
 * - `void`: cancelled without a payment
 */
export const PAYMENT_STATES = ['pending', 'on-delivery', 'paid', 'part-refunded', 'refunded', 'void'] as const
export type PaymentState = typeof PAYMENT_STATES[number]

export const FULFILMENT_STATES = ['new', 'preparing', 'shipped', 'delivered', 'cancelled'] as const
export type FulfilmentState = typeof FULFILMENT_STATES[number]

/** What a person has to look at. */
export const ATTENTION = [
  /** Paid after the order had ended. Goods were still there, so the order goes on. */
  'late-payment',
  /** Paid, but the goods are gone. */
  'paid-without-stock',
  /** Paid twice: one of them must go back. */
  'paid-twice',
  /** Cancelled, and the customer's money is still with the shop. */
  'refund-due',
  /**
   * The bank says that the customer paid, or contradicts itself, or could not be asked, and the shop has no money.
   * The shop keeps asking the provider.
   */
  'payment-unclear',
  /**
   * A payment that nobody waits for any more is still open at the bank, which says that nothing was paid. Most often the
   * customer only left the page, so this is no warning. It becomes `payment-unclear` when the bank says anything else.
   */
  'payment-open',
  /** The customer says that a transfer was sent, and no goods are held for it: it came late, or nobody looked in time. */
  'transfer-check',
] as const
export type Attention = typeof ATTENTION[number]

/** Worth knowing, and not wrong: neither counted nor shown as a warning. */
export const QUIET_ATTENTION: readonly Attention[] = ['payment-open']

/** Somebody's money may be with the shop. These marks only go with a refund, a payment, or a stated outcome. */
export const MONEY_ATTENTION: readonly Attention[] = ['refund-due', 'paid-without-stock', 'paid-twice', 'payment-unclear', 'payment-open', 'transfer-check']

/** How a person can settle what the shop cannot find out or do itself. */
export const RESOLUTIONS = ['nothing-was-paid', 'provider-returned-it', 'agreed-with-customer'] as const

/** `online`: at a provider. `transfer`: the customer sends money and staff confirm. `on-delivery`: at the door. */
export const PAYMENT_FLOWS = ['online', 'transfer', 'on-delivery'] as const
export type PaymentFlow = typeof PAYMENT_FLOWS[number]

/** An order number as a person writes it: any digits and letter case, with or without the `O-`. Null when it cannot be one. */
export function readOrderNumber(text: string): string | null {
  const match = /^(?:O-?)?([2-9A-HJKMNP-Z]{8})$/.exec(normalizeDigits(text).toUpperCase().replace(/[\s\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, ''))
  return match ? `O-${match[1]}` : null
}
