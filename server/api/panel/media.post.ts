import { getQuery, getRequestHeader } from 'h3'
import { defineApi, requireStaff } from '../../http'
import { OperationError } from '../../operations/errors'
import { uploadMedia } from '../../operations/media'
import { MAX_VIDEO_BYTES, tooLarge } from '../../operations/media/ingest'
import { runOperation } from '../../runtime'

const IDLE_MS = 180_000

const NUMBERS = ['width', 'height', 'durationMs']

/**
 * Uploads one file: the request body is the file itself, not a form, and is never held in memory whole
 * unless it is an image. Details go in the address: `?name=…&alt.fa=…&alt.en=…&poster=M-3&width=…&height=…`.
 * With an `Idempotency-Key` it is stored once, however often it arrives.
 */
export default defineApi(async (event) => {
  const actor = await requireStaff(event)
  if (getRequestHeader(event, 'content-type')?.startsWith('multipart/')) {
    throw new OperationError('invalid_input', 'Send the file itself as the request body, not a form.', { reason: 'form_not_supported' })
  }
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_VIDEO_BYTES) throw tooLarge('video', MAX_VIDEO_BYTES)

  // The whole upload may take an hour, but not stand still. Waiting for a turn takes at most a minute and a half.
  event.node.req.setTimeout(IDLE_MS, () => event.node.req.destroy())
  const input: Record<string, unknown> = { file: event.node.req }
  const alt: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(getQuery(event))) {
    if (name.startsWith('alt.')) alt[name.slice(4)] = value
    else if (name !== 'file' && name !== 'alt') input[name] = NUMBERS.includes(name) ? Number(value) : value
  }
  return { result: await runOperation(uploadMedia, { ...input, alt }, actor, { requestId: getRequestHeader(event, 'idempotency-key') }) }
})
