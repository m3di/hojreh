import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getCheckout } from '../../../operations/orders/place'
import { runOperation } from '../../../runtime'
import { queryLanguage } from '../../../storefront-query'
import { basketToken, countBasket, limitVisitor } from '../../../storefront-visitor'

export default defineApi(async (event) => {
  limitVisitor(event, 'basket')
  const checkout = await runOperation(getCheckout, { basket: basketToken(event), language: queryLanguage(event) }, VISITOR)
  countBasket(event, checkout.basket.count)
  return checkout
})
