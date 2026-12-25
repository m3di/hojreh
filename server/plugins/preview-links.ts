import type { H3Event } from 'h3'

declare module 'h3' {
  interface H3EventContext {
    /** A preview link that was just opened: its token, and the address without it, still encoded as `event.path` is not. */
    previewLink?: { token: string, address: string }
  }
}

/**
 * Takes the token out of the address before anything else sees it. Errors are logged with their address, and
 * whoever reads a log could open the draft.
 */
function hidePreviewToken(event: H3Event): void {
  const [path, query] = (event.node.req.url ?? '/').split(/\?(.*)/s) as [string, string?]
  if (!query) return
  const values = new URLSearchParams(query)
  const token = values.get('preview')
  if (token === null) return
  values.delete('preview')
  const address = values.size ? `${path}?${values}` : path
  event.context.previewLink = { token, address }
  event.node.req.url = address
}

export default defineNitroPlugin((nitro) => {
  // Not a middleware: h3 remembers the address before it calls the first one.
  const handle = nitro.h3App.handler
  nitro.h3App.handler = Object.assign((event: H3Event) => {
    hidePreviewToken(event)
    return handle(event)
  }, handle)
})
