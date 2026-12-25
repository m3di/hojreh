import { getRequestHeader, sendRedirect } from 'h3'
import type { H3Event } from 'h3'
import { LANGUAGE_CODES } from '../../../../shared/languages'
import { readOrderNumber } from '../../../../shared/orders'
import { findOrderPath, orderPath } from '../../../../shared/paths'
import { defineApi, readForm, readJson } from '../../../http'
import { VISITOR } from '../../../operations/actor'
import { findOrder } from '../../../operations/orders/track'
import { toOperationError } from '../../../operations/runner'
import { runOperation } from '../../../runtime'
import { limitVisitor } from '../../../storefront-visitor'

async function find(event: H3Event, { number, phone }: Record<string, unknown>) {
  limitVisitor(event, 'find')
  // Counted for every number alike, whether there is such an order or not.
  const known = readOrderNumber(String(number).slice(0, 60))
  if (known) limitVisitor(event, 'findOrder', known)
  return runOperation(findOrder, { number, phone }, VISITOR)
}

/** Answers the page's script with JSON, and a form sent without a script with the next page. */
export default defineApi(async (event) => {
  if (!getRequestHeader(event, 'content-type')?.startsWith('application/x-www-form-urlencoded')) return find(event, await readJson(event))
  const form = await readForm(event)
  const language = LANGUAGE_CODES.find(code => code === form.language) ?? LANGUAGE_CODES[0]
  try {
    const { number, key } = await find(event, form)
    return sendRedirect(event, orderPath(language, number, key), 303)
  }
  catch (error) {
    const { code } = toOperationError(error, 'orders/find')
    const problem = code === 'rate_limited' ? 'often' : code === 'not_found' || code === 'invalid_input' ? 'none' : 'other'
    return sendRedirect(event, `${findOrderPath(language)}?problem=${problem}`, 303)
  }
})
