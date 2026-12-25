import { describe, expect, it } from 'vitest'
import { canCancel, progressOf, refundOf, warningOf, weightiestAnswer } from '../../app/forms/order'
import type { OrderState } from '../../app/forms/order'
import { ATTENTION } from '../../shared/orders'

const order = (values: Partial<OrderState> = {}): OrderState => ({
  paymentState: 'paid', fulfilment: 'new', attention: [], cancelReason: null, stock: 'taken', total: 1000, paid: 1000, refunded: 0,
  payment: { flow: 'online', transferSent: false, paidAtProvider: false }, ...values,
})
const transfer = (transferSent: boolean) => ({ flow: 'transfer' as const, transferSent, paidAtProvider: false })

describe('the next step of an order', () => {
  it('leads a paid order from the shelf to the door', () => {
    expect((['new', 'preparing', 'shipped', 'delivered'] as const).map(fulfilment => progressOf(order({ fulfilment })).next)).toEqual(['prepare', 'ship', 'deliver', null])
  })

  it('asks for the cash of an order that is paid at the door', () => {
    const cash = (fulfilment: OrderState['fulfilment']) => progressOf(order({ paymentState: 'on-delivery', payment: { flow: 'on-delivery', transferSent: false, paidAtProvider: false }, fulfilment, paid: 0 }))
    expect(cash('shipped')).toEqual({ situation: 'collect', next: 'collect-cash', others: ['deliver'] })
    expect(cash('delivered')).toEqual({ situation: 'owes-cash', next: 'collect-cash', others: [] })
  })

  it('never offers to send what is not paid or not there', () => {
    const online = progressOf(order({ paymentState: 'pending', stock: 'held', paid: 0 }))
    expect(online).toEqual({ situation: 'waiting-online', next: null, others: ['check-payment'] })
    expect(progressOf(order({ stock: 'none', attention: ['paid-without-stock'] }))).toEqual({ situation: 'without-goods', next: null, others: [] })
  })

  it('confirms a transfer that was announced, or that was seen on the account before', () => {
    const waiting = { paymentState: 'pending' as const, stock: 'held' as const, paid: 0 }
    expect(progressOf(order({ ...waiting, payment: transfer(true) })).next).toBe('confirm-transfer')
    expect(progressOf(order({ ...waiting, payment: transfer(false) }))).toMatchObject({ next: null, others: ['confirm-transfer'] })
    expect(progressOf(order({ paymentState: 'void', fulfilment: 'cancelled', cancelReason: 'unpaid', payment: transfer(false) }))).toMatchObject({ situation: 'ended', others: ['confirm-transfer'] })
  })

  it('never calls an order unpaid whose money came, and lets it go on also after its warning was closed', () => {
    const late = { stock: 'none' as const, fulfilment: 'cancelled' as const, cancelReason: 'unpaid' }
    expect(progressOf(order({ ...late, attention: ['paid-without-stock'] }))).toMatchObject({ situation: 'without-goods', others: [] })
    expect(progressOf(order(late))).toMatchObject({ situation: 'without-goods', others: ['reopen'] })
    expect(progressOf(order({ stock: 'none' }))).toMatchObject({ situation: 'without-goods', others: ['reopen'] })
    expect(progressOf(order({ ...late, paymentState: 'refunded' })).situation).toBe('cancelled')
    expect(progressOf(order({ ...late, paymentState: 'void', paid: 0, payment: { flow: 'online', transferSent: false, paidAtProvider: true } })).situation).toBe('cancelled')
    expect(progressOf(order({ ...late, cancelReason: 'staff' }))).toMatchObject({ situation: 'cancelled', others: [] })
  })

  it('has a refunded order cancelled, so that its goods come back', () => {
    expect(progressOf(order({ paymentState: 'refunded', refunded: 1000 }))).toEqual({ situation: 'refunded', next: 'cancel', others: [] })
    expect(progressOf(order({ paymentState: 'refunded', refunded: 1000, stock: 'none' })).situation).toBe('refunded-without-goods')
  })

  it('goes on sending while a second payment waits to go back', () => {
    expect(progressOf(order({ attention: ['paid-twice'], paid: 2000 })).next).toBe('prepare')
  })

  it('cannot cancel what has arrived or is cancelled already', () => {
    expect((['new', 'shipped', 'delivered', 'cancelled'] as const).map(fulfilment => canCancel({ fulfilment }))).toEqual([true, true, false, false])
  })
})

describe('a warning about money', () => {
  it('always has something that can be done', () => {
    for (const attention of ATTENTION) expect(warningOf(attention, order()).actions.length, attention).toBeGreaterThan(0)
  })

  it('shows the answer that matters when a customer tried more than once', () => {
    expect(weightiestAnswer(['unneeded', 'failed'])).toBe('unneeded')
    expect(weightiestAnswer(['paid', 'failed', 'unclear', 'waiting'])).toBe('unclear')
    expect(weightiestAnswer(['paid', 'failed'])).toBe('failed')
    expect(weightiestAnswer([])).toBeNull()
  })

  it('does not offer "nothing was paid" against the word of the bank', () => {
    expect(warningOf('payment-unclear', order()).resolutions).toContain('nothing-was-paid')
    expect(warningOf('payment-unclear', order({ payment: { flow: 'online', transferSent: false, paidAtProvider: true } })).resolutions).toEqual(['provider-returned-it', 'agreed-with-customer'])
  })

  it('never lets money in the books be explained away', () => {
    for (const attention of ['refund-due', 'paid-twice', 'paid-without-stock'] as const) expect(warningOf(attention, order()).resolutions).toEqual(['agreed-with-customer'])
  })

  it('has a transfer that may still arrive confirmed or cancelled, not closed', () => {
    const pending = warningOf('transfer-check', order({ paymentState: 'pending', payment: transfer(true) }))
    expect(pending).toEqual({ actions: ['confirm-transfer', 'cancel'], resolutions: [] })
  })

  it('proposes to send back only what came in twice, or everything of a cancelled order', () => {
    expect(refundOf(order({ attention: ['paid-twice'], paid: 2000 }))).toBe(1000)
    expect(refundOf(order({ attention: ['paid-twice', 'refund-due'], paid: 2000, fulfilment: 'cancelled' }))).toBe(2000)
    expect(refundOf(order({ paid: 1000, refunded: 300 }))).toBe(700)
  })
})
