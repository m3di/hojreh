import type { H3Event } from 'h3'
import { isPrivatePage } from '../security/path'

declare module 'h3' {
  interface H3EventContext {
    /** The key of a customer's order link that was just opened. It is no longer in the address. */
    orderKey?: string
  }
}

/**
 * Takes the key out of the address of an order's page before anything else sees it, as with preview links: errors are
 * logged with their address, and whoever reads a log could open the order. In the browser the address keeps it.
 */
function hideOrderKey(event: H3Event): void {
  const [path, query] = (event.node.req.url ?? '/').split(/\?(.*)/s) as [string, string?]
  if (!query) return
  const values = new URLSearchParams(query)
  const key = values.get('key')
  if (key === null || !isPrivatePage(path)) return
  values.delete('key')
  event.context.orderKey = key.slice(0, 100)
  event.node.req.url = values.size ? `${path}?${values}` : path
}

export default defineNitroPlugin((nitro) => {
  // Not a middleware: h3 remembers the address before it calls the first one.
  const handle = nitro.h3App.handler
  nitro.h3App.handler = Object.assign((event: H3Event) => {
    hideOrderKey(event)
    return handle(event)
  }, handle)
})
