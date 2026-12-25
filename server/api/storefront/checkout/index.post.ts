import { defineApi, readJson } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { placeOrder } from '../../../operations/orders/place'
import { startPayment } from '../../../payments'
import { runOperation } from '../../../runtime'
import { basketToken, countBasket, limitVisitor, paymentServices, sourceOf } from '../../../storefront-visitor'

/** Places the order and starts its payment. `payAt` is the provider's page, or null when there is none to go to. */
export default defineApi(async (event) => {
  const basket = basketToken(event)
  limitVisitor(event, 'checkout')
  limitVisitor(event, 'checkoutOfBasket', basket ?? 'none')
  const { number, key, payOnline } = await runOperation(placeOrder, { ...await readJson(event), basket, source: sourceOf(event) }, VISITOR)
  countBasket(event, 0)
  // The order stands whatever happens now: its page offers to pay again.
  const payAt = payOnline ? await startPayment(paymentServices(), number).catch(() => null) : null
  return { number, key, payAt }
})
