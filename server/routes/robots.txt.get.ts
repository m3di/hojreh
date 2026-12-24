import { defineEventHandler, setResponseHeaders } from 'h3'
import { getConfig } from '../runtime'

/** Lists with filters stay open on purpose: they say `noindex`, which a crawler can only read if it may visit them. */
export default defineEventHandler((event) => {
  setResponseHeaders(event, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' })
  return `User-agent: *\nDisallow: /panel\nDisallow: /api/\n\nSitemap: ${getConfig().url}/sitemap.xml\n`
})
