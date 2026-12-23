import { z } from 'zod'
import { defineApi, readJson, requireStaff } from '../../../http'
import { getOAuth } from '../../../mcp/services'
import { OperationError } from '../../../operations/errors'

const input = z.strictObject({ request: z.record(z.string(), z.unknown()), scopes: z.array(z.string().max(100)).max(100) })

/** A signed-in person agreed. The request is checked again: the page only showed it. */
export default defineApi(async (event) => {
  const staff = await requireStaff(event)
  const parsed = input.safeParse(await readJson(event))
  if (!parsed.success) throw new OperationError('invalid_input', 'Send the request and the chosen scopes')
  return getOAuth().authorize(parsed.data.request, parsed.data.scopes, staff)
})
