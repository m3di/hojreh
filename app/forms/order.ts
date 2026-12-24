import type { Attention, FulfilmentState, PaymentFlow, PaymentState, RESOLUTIONS } from '#shared/orders'

/** What decides where an order stands, as `orders.get` returns it. */
export interface OrderState {
  paymentState: PaymentState
  fulfilment: FulfilmentState
  attention: Attention[]
  /** `staff` or `unpaid`, once it is cancelled. */
  cancelReason: string | null
  stock: 'held' | 'taken' | 'none'
  total: number
  paid: number
  refunded: number
  payment: { flow: PaymentFlow, transferSent: boolean, /** The bank says so, and the shop has no money. */ paidAtProvider: boolean }
}

export type Resolution = typeof RESOLUTIONS[number]
export type Step = 'check-payment' | 'confirm-transfer' | 'prepare' | 'ship' | 'collect-cash' | 'deliver' | 'reopen' | 'cancel'
/** Where an order stands, in one word that has a sentence in the panel. */
export type Situation = 'warning' | 'waiting-online' | 'waiting-transfer' | 'check-transfer' | 'prepare' | 'ship' | 'collect' | 'deliver' | 'owes-cash'
  | 'done' | 'cancelled' | 'ended' | 'without-goods' | 'refunded' | 'refunded-without-goods'

export interface Progress {
  situation: Situation
  /** The one thing to do next, if there is any. */
  next: Step | null
  /** What can be done instead, less often. */
  others: Step[]
}

/**
 * Where an order stands and what to do next. Goods that are paid and set aside go on their way also while something is
 * open about money, such as a second payment: the customer waits for them.
 */
export function progressOf(order: OrderState): Progress {
  const { fulfilment, paymentState, payment, attention } = order
  if (fulfilment === 'delivered') {
    return paymentState === 'on-delivery' ? { situation: 'owes-cash', next: 'collect-cash', others: [] } : { situation: 'done', next: null, others: [] }
  }
  const lacksGoods = paymentState === 'paid' && order.stock === 'none' && (fulfilment === 'new' || (fulfilment === 'cancelled' && order.cancelReason === 'unpaid'))
  // The warning has the button too, as long as it is there.
  if (lacksGoods) return { situation: 'without-goods', next: null, others: attention.includes('paid-without-stock') ? [] : ['reopen'] }
  // Paid too late and then refunded, or paid says the bank: that is no order that ended without money.
  if (fulfilment === 'cancelled') return { situation: paymentState === 'void' && !payment.paidAtProvider && order.cancelReason === 'unpaid' ? 'ended' : 'cancelled', next: null, others: lateTransfer(order) }
  if (paymentState === 'pending') {
    if (payment.flow === 'online') return { situation: 'waiting-online', next: null, others: ['check-payment'] }
    // The warning says the same and has the button.
    if (attention.includes('transfer-check')) return { situation: 'warning', next: null, others: [] }
    return payment.transferSent
      ? { situation: 'check-transfer', next: 'confirm-transfer', others: [] }
      : { situation: 'waiting-transfer', next: null, others: ['confirm-transfer'] }
  }
  if (paymentState === 'refunded') return { situation: order.stock === 'taken' ? 'refunded' : 'refunded-without-goods', next: 'cancel', others: [] }
  const isPaid = ['paid', 'part-refunded', 'on-delivery'].includes(paymentState)
  if (!isPaid || order.stock !== 'taken') return { situation: 'warning', next: null, others: [] }
  if (fulfilment === 'new') return { situation: 'prepare', next: 'prepare', others: ['ship'] }
  if (fulfilment === 'preparing') return { situation: 'ship', next: 'ship', others: [paymentState === 'on-delivery' ? 'collect-cash' : 'deliver'] }
  return paymentState === 'on-delivery'
    ? { situation: 'collect', next: 'collect-cash', others: ['deliver'] }
    : { situation: 'deliver', next: 'deliver', others: [] }
}

/** Money for an order that has ended can still arrive, also when the customer never said so. */
const lateTransfer = ({ payment, paymentState, attention }: OrderState): Step[] =>
  payment.flow === 'transfer' && paymentState === 'void' && !attention.includes('transfer-check') ? ['confirm-transfer'] : []

export const canCancel = ({ fulfilment }: Pick<OrderState, 'fulfilment'>) => !['delivered', 'cancelled'].includes(fulfilment)

/** The customer's money that is with the shop. */
export const moneyKept = ({ paid, refunded }: Pick<OrderState, 'paid' | 'refunded'>) => paid - refunded

/** What most likely goes back: all of it, or only what came in twice. */
export function refundOf(order: OrderState): number {
  const kept = moneyKept(order)
  return order.attention.includes('paid-twice') && order.fulfilment !== 'cancelled' && kept > order.total ? kept - order.total : kept
}

export type WarningAction = 'check-payment' | 'confirm-transfer' | 'reopen' | 'refund' | 'cancel' | 'resolve' | 'seen'

export type Answer = 'paid' | 'failed' | 'waiting' | 'unneeded' | 'unclear'
const BY_WEIGHT: Answer[] = ['unneeded', 'unclear', 'waiting', 'failed', 'paid']
/** The answer that matters when a customer tried more than once: a refused try says nothing about the money of another. */
export const weightiestAnswer = (answers: readonly string[]): Answer | null => BY_WEIGHT.find(answer => answers.includes(answer)) ?? null

/** What can be done about a warning, the most fitting first, and with which outcomes it can be closed by hand. */
export function warningOf(attention: Attention, order: OrderState): { actions: WarningAction[], resolutions: Resolution[] } {
  const looked: Resolution[] = ['nothing-was-paid', 'provider-returned-it', 'agreed-with-customer']
  // The shop has this money in its books, so it cannot be explained away.
  const agreed: Resolution[] = ['agreed-with-customer']
  const refund: WarningAction[] = moneyKept(order) > 0 ? ['refund'] : []
  switch (attention) {
    case 'late-payment': return { actions: ['seen'], resolutions: [] }
    case 'paid-without-stock': return { actions: [...order.paymentState === 'paid' ? ['reopen' as const] : [], ...refund, 'resolve'], resolutions: agreed }
    case 'paid-twice':
    case 'refund-due': return { actions: [...refund, 'resolve'], resolutions: agreed }
    case 'payment-open':
    case 'payment-unclear': return {
      actions: ['check-payment', 'resolve'],
      // The bank says that something was paid.
      resolutions: order.payment.paidAtProvider ? looked.filter(item => item !== 'nothing-was-paid') : looked,
    }
    case 'transfer-check': return order.paymentState === 'pending'
      ? { actions: ['confirm-transfer', 'cancel'], resolutions: [] }
      : { actions: ['confirm-transfer', 'resolve'], resolutions: looked }
  }
}
