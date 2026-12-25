import type { FulfilmentState, PaymentState } from '#shared/orders'

interface Row { paymentState: PaymentState, fulfilment: FulfilmentState, transferSent: boolean }

/** Orders in the words of a shop owner. */
export function useOrderText() {
  const { t, money, language } = useLanguage()

  /** One word for where an order is, from its two states. Unpaid comes first: nothing else can happen before that. */
  function stateOf(row: Row): { text: string, tone: string } {
    if (row.fulfilment === 'cancelled') return { text: t('panel.option.fulfilment.cancelled'), tone: '' }
    if (row.paymentState === 'pending') {
      return row.transferSent ? { text: t('panel.orders.state.check'), tone: 'badge-brand' } : { text: t('panel.option.paymentState.pending'), tone: '' }
    }
    // Nothing is to be packed or sent any more.
    if (row.paymentState === 'refunded' && row.fulfilment !== 'delivered') return { text: t('panel.option.paymentState.refunded'), tone: '' }
    return { text: t(`panel.option.fulfilment.${row.fulfilment}`), tone: row.fulfilment === 'delivered' ? 'badge-good' : row.fulfilment === 'shipped' ? '' : 'badge-brand' }
  }

  const rials = (amount: number) => money({ amount, currency: 'IRR' })
  const number = (value: number) => new Intl.NumberFormat(language.value).format(value)
  /** `0912…`, as people in Iran write and dial it. Other numbers keep their country code. */
  const phoneText = (phone: string) => phone.replace(/^\+98/, '0')

  return { stateOf, rials, number, phoneText }
}
