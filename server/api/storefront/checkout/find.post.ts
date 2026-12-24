import { defineApi, readJson } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { findPlacedOrder } from '../../../operations/orders/place'
import { runOperation } from '../../../runtime'
import { basketToken, limitVisitor } from '../../../storefront-visitor'

/** What became of an order whose answer never reached the page. */
export default defineApi(async (event) => {
  limitVisitor(event, 'basket')
  return runOperation(findPlacedOrder, { basket: basketToken(event), key: (await readJson(event)).key }, VISITOR)
})
