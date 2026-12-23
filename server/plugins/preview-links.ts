import type { H3Event } from 'h3'

declare module 'h3' {
  interface H3EventContext {
    /** The token of a preview link that was just opened. It is no longer in the address. */
    previewLink?: string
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
  event.context.previewLink = token
  event.node.req.url = values.size ? `${path}?${values}` : path
}

export default defineNitroPlugin((nitro) => {
  // Not a middleware: h3 remembers the address before it calls the first one.
  const handle = nitro.h3App.handler
  nitro.h3App.handler = Object.assign((event: H3Event) => {
    hidePreviewToken(event)
    return handle(event)
  }, handle)
})
