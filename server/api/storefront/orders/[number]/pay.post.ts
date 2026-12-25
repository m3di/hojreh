import { getRouterParam } from 'h3'
import { defineApi, readJson } from '../../../../http'
import { VISITOR } from '../../../../operations/actor'
import { payableOrder } from '../../../../operations/orders/track'
import { startPayment } from '../../../../payments'
import { runOperation } from '../../../../runtime'
import { limitVisitor, paymentServices } from '../../../../storefront-visitor'

/** Another try at paying online. */
export default defineApi(async (event) => {
  limitVisitor(event, 'pay')
  const { key } = await readJson(event)
  const { number } = await runOperation(payableOrder, { number: getRouterParam(event, 'number'), key }, VISITOR)
  limitVisitor(event, 'payOrder', number)
  return { payAt: await startPayment(paymentServices(), number) }
})
