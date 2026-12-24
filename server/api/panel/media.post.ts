import { getRequestHeader } from 'h3'
import { defineApi, requireStaff } from '../../http'
import { uploadMedia } from '../../operations/media'
import { runOperation } from '../../runtime'
import { uploadBody, uploadDetails } from '../../upload-body'

/**
 * Uploads one file: the request body is the file itself, not a form, and is never held in memory whole
 * unless it is an image. Details go in the address, see `uploadDetails`.
 * With an `Idempotency-Key` it is stored once, however often it arrives.
 */
export default defineApi(async (event) => {
  const actor = await requireStaff(event)
  const input = { ...uploadDetails(event), file: uploadBody(event) }
  return { result: await runOperation(uploadMedia, input, actor, { requestId: getRequestHeader(event, 'idempotency-key') }) }
})
