import { createError, defineEventHandler, getRouterParam, setResponseHeaders } from 'h3'
import { VISITOR } from '../../operations/actor'
import { getShop } from '../../operations/storefront'
import { getSitemap } from '../../operations/storefront/sitemap'
import { getConfig, runOperation } from '../../runtime'
import { sitemapXml } from '../../sitemap'

/**
 * A part with a thousand products takes a while to make, and robots ask for all parts at once. Each is kept for a few
 * minutes, which is far fresher than any search engine needs.
 */
const LIFE = 5 * 60_000
const kept = new Map<number, { until: number, xml: Promise<string | null> }>()

async function make(part: number): Promise<string | null> {
  const found = await runOperation(getSitemap, { part }, VISITOR)
  if (part >= found.parts) return null
  const { settings } = await runOperation(getShop, {}, VISITOR)
  return sitemapXml(getConfig().url, found.entries, settings.languages.default)
}

function read(part: number): Promise<string | null> {
  const now = Date.now()
  const known = kept.get(part)
  if (known && known.until > now) return known.xml
  const xml = make(part)
  // A part that does not exist, or failed, is not remembered: otherwise anyone could fill the memory.
  const forget = () => { if (kept.get(part)?.xml === xml) kept.delete(part) }
  xml.then(text => text === null && forget(), forget)
  if (kept.size >= 20) kept.delete(kept.keys().next().value!)
  kept.set(part, { until: now + LIFE, xml })
  return xml
}

export default defineEventHandler(async (event) => {
  const number = /^(0|[1-9]\d{0,4})\.xml$/.exec(getRouterParam(event, 'part') ?? '')?.[1]
  const xml = number === undefined ? null : await read(Number(number))
  if (xml === null) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  setResponseHeaders(event, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' })
  return xml
})
