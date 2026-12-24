import type { IncomingMessage } from 'node:http'
import { getQuery, getRequestHeader } from 'h3'
import type { H3Event } from 'h3'
import { OperationError } from './operations/errors'
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, tooLarge } from './operations/media/ingest'

const IDLE_MS = 180_000

const NUMBERS = ['width', 'height', 'durationMs']

/** The file that is the body of a request. It is a stream, so a file too large to be accepted is never read whole. */
export function uploadBody(event: H3Event, kind: 'image' | 'video' = 'video'): IncomingMessage {
  if (getRequestHeader(event, 'content-type')?.startsWith('multipart/')) {
    throw new OperationError('invalid_input', 'Send the file itself as the request body, not a form.', { reason: 'form_not_supported' })
  }
  const limit = kind === 'image' ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > limit) throw tooLarge(kind, limit)

  // The whole upload may take an hour, but not stand still. Waiting for a turn takes at most a minute and a half.
  event.node.req.setTimeout(IDLE_MS, () => event.node.req.destroy())
  return event.node.req
}

/** What the address says about the file: `?name=…&alt.fa=…&alt.en=…&poster=M-3&width=…&height=…`. Not checked yet. */
export function uploadDetails(event: H3Event): Record<string, unknown> & { alt: Record<string, unknown> } {
  const details: Record<string, unknown> = {}
  const alt: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(getQuery(event))) {
    if (name.startsWith('alt.')) alt[name.slice(4)] = value
    else if (!['file', 'alt', 'key', 'upload'].includes(name)) details[name] = NUMBERS.includes(name) ? Number(value) : value
  }
  return { ...details, alt }
}
