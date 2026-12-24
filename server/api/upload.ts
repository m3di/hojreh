import { getMethod, getQuery, setResponseHeader } from 'h3'
import { defineApi } from '../http'
import { OperationError } from '../operations/errors'
import { findUpload, receiveMedia } from '../operations/media/uploads'
import { getDb, runOperation } from '../runtime'
import { uploadBody, uploadDetails } from '../upload-body'

/**
 * Where an agent sends one file from its own computer, with an address from `media.request-upload` and nothing else:
 * `curl -T photo.jpg "<address>"`. Details may be added to the address, and replace those given before.
 */
export default defineApi(async (event) => {
  if (!['PUT', 'POST'].includes(getMethod(event))) {
    setResponseHeader(event, 'allow', 'PUT, POST')
    throw new OperationError('invalid_input', 'Send the file with PUT, as the body of the request: curl -T photo.jpg "<address>"', { reason: 'send_with_put' })
  }
  const { actor, upload, kind, details } = await findUpload(getDb(), String(event.context.uploadKey ?? getQuery(event).key ?? ''))
  const { alt, ...sent } = uploadDetails(event)
  const input = { ...details, ...sent, alt: { ...details.alt as object, ...alt }, upload, file: uploadBody(event, kind) }
  return { result: await runOperation(receiveMedia, input, actor) }
})
