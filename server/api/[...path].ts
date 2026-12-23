import { defineApi } from '../http'
import { OperationError } from '../operations/errors'

/** Without this, unknown endpoints would be rendered as pages. */
export default defineApi(async () => {
  throw new OperationError('not_found', 'There is no such endpoint')
})
