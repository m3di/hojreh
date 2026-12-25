import { getRouterParam } from 'h3'
import { defineApi, readJson } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { OperationError } from '../../../operations/errors'
import { acceptBasket, addToBasket, setBasketDiscount, setInBasket } from '../../../operations/orders/basket'
import { runOperation } from '../../../runtime'
import { basketToken, keepBasket, limitVisitor, sendBasket } from '../../../storefront-visitor'

/** Changes the visitor's basket. The body is the operation's input without the token, which stays in the cookie. */
export default defineApi(async (event) => {
  limitVisitor(event, 'basket')
  const body = await readJson(event)
  const basket = basketToken(event)
  const input = { ...body, basket }
  switch (getRouterParam(event, 'action')) {
    case 'add': {
      const { started, basket: view } = await runOperation(addToBasket, input, VISITOR)
      const answer = sendBasket(event, view)
      // Last, so that a new basket replaces the cookie of one that has expired.
      if (started) keepBasket(event, started)
      return answer
    }
    case 'set': return sendBasket(event, await runOperation(setInBasket, input, VISITOR))
    case 'accept': return sendBasket(event, await runOperation(acceptBasket, input, VISITOR))
    case 'discount':
      limitVisitor(event, 'discount')
      limitVisitor(event, 'discountOfBasket', basket ?? 'none')
      return sendBasket(event, await runOperation(setBasketDiscount, input, VISITOR))
    default: throw new OperationError('not_found', 'There is no such endpoint')
  }
})
