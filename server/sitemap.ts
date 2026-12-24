import type { SitemapEntry } from './operations/storefront/sitemap'

const escape = (text: string) => text
  // Control characters are not allowed in XML, not even escaped.
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\v\f\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'

/** Paths are already encoded; addresses of media may be on another host. */
const absolute = (origin: string, path: string) => escape(new URL(path, origin).href)

export function sitemapIndex(origin: string, parts: number): string {
  const files = Array.from({ length: parts }, (_, part) => `<sitemap><loc>${absolute(origin, `/sitemap/${part}.xml`)}</loc></sitemap>`)
  return `${HEAD}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${files.join('')}</sitemapindex>`
}

/** One `<url>` per language, each naming all of them, as search engines ask for. */
export function sitemapXml(origin: string, entries: SitemapEntry[], defaultLanguage: string): string {
  const urls = entries.flatMap(({ paths, changedAt, images, videos }) => {
    const languages = Object.entries(paths)
    const links = languages.length > 1
      ? [...languages, ...languages.filter(([language]) => language === defaultLanguage).map(([, path]) => ['x-default', path])]
          .map(([language, path]) => `<xhtml:link rel="alternate" hreflang="${language}" href="${absolute(origin, path!)}"/>`).join('')
      : ''
    const pictures = images.map(url => `<image:image><image:loc>${absolute(origin, url)}</image:loc></image:image>`).join('')
    const films = videos.map(({ url, thumbnail, title, description, durationMs }) => '<video:video>'
      + `<video:thumbnail_loc>${absolute(origin, thumbnail)}</video:thumbnail_loc><video:title>${escape(title.slice(0, 100))}</video:title>`
      + `<video:description>${escape(description.slice(0, 2000))}</video:description><video:content_loc>${absolute(origin, url)}</video:content_loc>`
      + `${durationMs ? `<video:duration>${Math.max(1, Math.round(durationMs / 1000))}</video:duration>` : ''}</video:video>`).join('')
    const changed = changedAt ? `<lastmod>${changedAt.toISOString()}</lastmod>` : ''
    return languages.map(([, path]) => `<url><loc>${absolute(origin, path!)}</loc>${changed}${links}${pictures}${films}</url>`)
  })
  return `${HEAD}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" `
    + 'xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">'
    + `${urls.join('')}</urlset>`
}
