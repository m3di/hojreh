import { defineEventHandler, setResponseHeaders } from 'h3'
import { VISITOR } from '../operations/actor'
import { getSitemap } from '../operations/storefront/sitemap'
import { getConfig, runOperation } from '../runtime'
import { sitemapIndex } from '../sitemap'

export default defineEventHandler(async (event) => {
  const { parts } = await runOperation(getSitemap, {}, VISITOR)
  setResponseHeaders(event, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-cache' })
  return sitemapIndex(getConfig().url, parts)
})
