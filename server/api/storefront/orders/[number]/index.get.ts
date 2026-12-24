import { getRequestHeader, getRouterParam } from 'h3'
import { ORDER_KEY_HEADER } from '../../../../../shared/paths'
import { defineApi } from '../../../../http'
import { VISITOR } from '../../../../operations/actor'
import { trackOrder } from '../../../../operations/orders/track'
import { runOperation } from '../../../../runtime'
import { queryLanguage } from '../../../../storefront-query'
import { limitVisitor } from '../../../../storefront-visitor'

/** The key comes in a header: addresses end up in logs. */
export default defineApi((event) => {
  limitVisitor(event, 'order')
  return runOperation(trackOrder, {
    number: getRouterParam(event, 'number'), key: (getRequestHeader(event, ORDER_KEY_HEADER) || '-').slice(0, 100), language: queryLanguage(event),
  }, VISITOR)
})
