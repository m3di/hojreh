import { createError, defineEventHandler, getRouterParam, sendRedirect, setResponseHeaders } from 'h3'
import { orderPath } from '../../../../shared/paths'
import { orderKey } from '../../../operations/orders/common'
import { returnedPayment } from '../../../payments'
import { limitVisitor, paymentServices } from '../../../storefront-visitor'

/**
 * Where a payment provider sends the customer back. Whatever else is in the address, such as `Status=OK`, came through
 * the browser and is not read: the provider is asked. Opening this again, or without having paid, changes nothing.
 */
export default defineEventHandler(async (event) => {
  setResponseHeaders(event, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' })
  try {
    limitVisitor(event, 'paymentReturn')
  }
  catch {
    throw createError({ statusCode: 429, statusMessage: 'Too many attempts' })
  }
  const found = await returnedPayment(paymentServices(), getRouterParam(event, 'token')!.slice(0, 200))
  if (!found) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  return sendRedirect(event, orderPath(found.language, found.number, orderKey(found.number)), 303)
})
