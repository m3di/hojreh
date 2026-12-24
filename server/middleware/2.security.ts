import { defineEventHandler, setResponseHeaders } from 'h3'
import { forbiddenOrigin, isSameOrigin } from '../http'
import { isPanelAddress } from '../security/path'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Paths called by other programs, which authenticate without cookies (MCP, uploads by agents, OAuth
 * tokens, provider callbacks). Never list a path that reads the session cookie.
 */
const COOKIELESS = ['/mcp', '/api/upload', '/oauth/token', '/oauth/register', '/oauth/revoke']

export default defineEventHandler((event) => {
  setResponseHeaders(event, {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'strict-origin-when-cross-origin',
  })
  const path = event.path.split('?')[0]!
  if (isPanelAddress(path)) setResponseHeaders(event, { 'cache-control': 'no-store' })
  if (SAFE_METHODS.has(event.method) || COOKIELESS.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) return
  if (!isSameOrigin(event)) throw forbiddenOrigin()
})
