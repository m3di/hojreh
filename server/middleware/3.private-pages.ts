import { defineEventHandler, setResponseHeaders } from 'h3'
import { visitorAddress } from '../http'
import { isPrivatePage } from '../security/path'

/**
 * Pages of one visitor: their basket, address and orders. Nobody else may keep or index them, and other sites see only
 * the shop's name as referrer, never the address with its key. Not even that would be too little: payment providers
 * compare it with the address the shop is registered with.
 */
export default defineEventHandler((event) => {
  if (!isPrivatePage(event.path)) return
  // While the page is drawn it asks the server's own API, which has no address of its own to count attempts by.
  event.context.visitorAddress = visitorAddress(event)
  setResponseHeaders(event, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'strict-origin' })
})
