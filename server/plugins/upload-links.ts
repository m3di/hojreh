import type { H3Event } from 'h3'

declare module 'h3' {
  interface H3EventContext {
    /** The key of the upload address in use. It is no longer in the address. */
    uploadKey?: string
  }
}

/** Takes the key out of the address before anything can log it, as with links to orders. */
function hideUploadKey(event: H3Event): void {
  const [path, query] = (event.node.req.url ?? '/').split(/\?(.*)/s) as [string, string?]
  if (!query || path !== '/api/upload') return
  const values = new URLSearchParams(query)
  event.context.uploadKey = values.get('key') ?? undefined
  values.delete('key')
  event.node.req.url = values.size ? `${path}?${values}` : path
}

export default defineNitroPlugin((nitro) => {
  // Not a middleware: h3 remembers the address before it calls the first one.
  const handle = nitro.h3App.handler
  nitro.h3App.handler = Object.assign((event: H3Event) => {
    hideUploadKey(event)
    return handle(event)
  }, handle)
})
