import { defineApi } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { getBasket } from '../../../operations/orders/basket'
import { runOperation } from '../../../runtime'
import { queryLanguage } from '../../../storefront-query'
import { basketToken, countBasket, limitVisitor } from '../../../storefront-visitor'

export default defineApi(async (event) => {
  limitVisitor(event, 'basket')
  const basket = await runOperation(getBasket, { basket: basketToken(event), language: queryLanguage(event) }, VISITOR)
  countBasket(event, basket.count)
  return basket
})
