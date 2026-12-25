import { createError, defineEventHandler, getRequestHeader, getRouterParam, sendStream, setResponseHeaders, setResponseStatus } from 'h3'
import { getDriver } from '../../runtime'

/** Serves files of the local storage driver. Files are never changed in place, so browsers may keep them. */
export default defineEventHandler(async (event) => {
  const notFound = () => createError({ statusCode: 404, statusMessage: 'Not found' })
  const key = getRouterParam(event, 'key') ?? ''
  const storage = await getDriver('storage', 'local')
  const file = await storage?.stat(key).catch((error) => {
    if (error instanceof RangeError) return null
    throw error
  })
  if (!storage || !file) throw notFound()

  setResponseHeaders(event, {
    'content-type': file.contentType,
    'cache-control': 'public, max-age=31536000, immutable',
    'content-security-policy': 'default-src \'none\'; sandbox',
    'accept-ranges': 'bytes',
  })
  const range = parseRange(getRequestHeader(event, 'range'), file.size)
  if (range === 'invalid') {
    setResponseStatus(event, 416)
    setResponseHeaders(event, { 'content-range': `bytes */${file.size}` })
    return ''
  }
  if (range) {
    setResponseStatus(event, 206)
    setResponseHeaders(event, { 'content-range': `bytes ${range.start}-${range.end}/${file.size}` })
  }
  setResponseHeaders(event, { 'content-length': range ? range.end - range.start + 1 : file.size })
  if (event.method === 'HEAD') return ''
  const opened = await storage.get(key, range ?? undefined)
  if (!opened) throw notFound()
  // A visitor who leaves early would otherwise leave the file open for good.
  const { stream } = opened
  if (event.node.res.closed || event.node.res.destroyed) stream.destroy()
  else event.node.res.once('close', () => stream.destroy())
  return sendStream(event, stream)
})

/** One range, which is all that video players ask for. Anything else gets the whole file. */
function parseRange(header: string | undefined, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start > end || start >= size ? 'invalid' as const : { start, end }
}
