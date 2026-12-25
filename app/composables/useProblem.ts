import type { MessageKey } from '~/utils/messages'

/** Reasons of the server that a visitor can do something about. */
const REASONS = {
  'sold_out': 'shop.problem.soldOut',
  'not_enough_stock': 'shop.problem.most',
  'item_limit': 'shop.problem.limit',
  'basket_full': 'shop.problem.full',
  'basket_empty': 'shop.basket.empty',
  'basket_changed': 'shop.problem.changed',
  'ordering_paused': 'shop.basket.paused',
  'minimum': 'shop.basket.minimum',
  'no_delivery': 'shop.problem.delivery',
  'no_payment': 'shop.problem.payment',
  'too_many_open': 'shop.problem.tooManyOpen',
  'too_many_from_here': 'shop.problem.tooManyHere',
  'too_large': 'shop.problem.payment',
  'not_payable': 'shop.problem.notPayable',
  'payment_starting': 'shop.problem.starting',
  'payment_unavailable': 'shop.problem.unavailable',
  'discount_unknown': 'shop.discount.unknown',
  'discount_not-yet': 'shop.discount.notYet',
  'discount_ended': 'shop.discount.ended',
  'discount_minimum': 'shop.discount.minimum',
  'discount_used-up': 'shop.discount.usedUp',
  'discount_used-by-you': 'shop.discount.usedByYou',
} satisfies Record<string, MessageKey>

/** Turns a failed request into a sentence for the visitor. */
export function useProblem() {
  const { t, money } = useLanguage()
  return (error: unknown): string => {
    const { code, details = {} } = apiFailure(error)
    const key = REASONS[details.reason as keyof typeof REASONS]
    const amount = typeof details.minimum === 'number' ? money({ amount: details.minimum, currency: 'IRR' }) : ''
    if (key) return t(key, { most: Number(details.most ?? 0), amount })
    return t(code === 'rate_limited' ? 'shop.problem.often' : 'shop.problem.other')
  }
}
