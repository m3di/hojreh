import { getRouterParam } from 'h3'
import { defineApi, readJson } from '../../../../http'
import { VISITOR } from '../../../../operations/actor'
import { sendTransferReference } from '../../../../operations/orders/track'
import { runOperation } from '../../../../runtime'
import { limitVisitor } from '../../../../storefront-visitor'

export default defineApi(async (event) => {
  limitVisitor(event, 'pay')
  const { key, reference } = await readJson(event)
  return runOperation(sendTransferReference, { number: getRouterParam(event, 'number'), key, reference }, VISITOR)
})
