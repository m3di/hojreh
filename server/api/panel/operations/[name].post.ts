import { getRequestHeader, getRouterParam } from 'h3'
import { defineApi, readJson, requireStaff } from '../../../http'
import { registry } from '../../../operations'
import { OperationError } from '../../../operations/errors'
import { runOperation } from '../../../runtime'

/**
 * Runs any operation as the signed-in staff member. The panel needs no other write endpoint for JSON. With an
 * `Idempotency-Key` a write is done once, however often it arrives.
 */
export default defineApi(async (event) => {
  const actor = await requireStaff(event)
  const name = getRouterParam(event, 'name') ?? ''
  const operation = registry.get(name)
  if (!operation) throw new OperationError('not_found', 'There is no such operation')
  return { result: await runOperation(operation, await readJson(event), actor, { requestId: getRequestHeader(event, 'idempotency-key') }) }
})
