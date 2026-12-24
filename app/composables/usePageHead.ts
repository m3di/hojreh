import { LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import { socialLinks } from '#shared/social'
import type { Settings } from '#shared/settings'
import type { Translated } from '#shared/translated'
import type { PublicImage } from '~~/server/operations/media/view'

interface PageHead {
  /** The shop's name is added, unless this is the shop's name. */
  title: string
  description?: string
  /** This page in each language of the shop, for `canonical` and `hreflang`. Left out on pages not meant for search engines. */
  paths?: Partial<Record<Language, string>>
  noindex?: boolean
  image?: PublicImage | null
  type?: 'website' | 'product'
  /** schema.org objects. */
  data?: object[]
}

/** The public address of the shop, without a slash at the end. */
export const useOrigin = () => useState<string>('origin', () => '')

/** Turns a path into a whole address, as canonical links and structured data need it. */
export function useAbsolute() {
  const origin = useOrigin()
  return (path: string) => new URL(path, origin.value).href
}

/** Title, description, addresses, share card and structured data of a page. */
export function usePageHead(read: () => PageHead) {
  const shop = useShop()
  const absolute = useAbsolute()
  const { language, pick } = useLanguage()

  useHead(() => {
    const { title, description, paths = {}, noindex, image, type = 'website', data = [] } = read()
    const name = pick(shop.value.settings.name)
    const own = paths[language.value]
    const { enabled, default: main } = shop.value.settings.languages
    const languages = enabled.filter(code => paths[code])
    const full = title === name || !title ? name : `${title} | ${name}`
    const picture = image?.sources.at(-1)
    return {
      title: full,
      meta: [
        ...description ? [{ name: 'description', content: description }, { property: 'og:description', content: description }] : [],
        ...noindex ? [{ name: 'robots', content: 'noindex, follow' }] : [],
        { property: 'og:title', content: title || name },
        { property: 'og:site_name', content: name },
        { property: 'og:type', content: type },
        { property: 'og:locale', content: LANGUAGES[language.value].locale.replace('-', '_') },
        ...own ? [{ property: 'og:url', content: absolute(own) }] : [],
        ...picture ? [{ property: 'og:image', content: absolute(picture.url) }] : [],
      ],
      link: [
        ...own ? [{ rel: 'canonical' as const, href: absolute(own) }] : [],
        ...languages.length > 1 && !noindex
          ? [...languages.map(code => [code, paths[code]!]), ['x-default', paths[main]!]]
              .map(([code, path]) => ({ rel: 'alternate' as const, type: 'text/html', hreflang: code, href: absolute(path!) }))
          : [],
      ],
      // `<` would let a product name close the script element.
      script: data.map(item => ({ type: 'application/ld+json', innerHTML: JSON.stringify({ '@context': 'https://schema.org', ...item }).replaceAll('<', '\\u003c') })),
    }
  })
}

/** Who runs the shop, with what its settings say about it. What is empty is left out. */
export function organizationData({ name, description, contact }: Pick<Settings, 'name' | 'description' | 'contact'>, pick: (text: Translated) => string, url: string) {
  const found = { description: pick(description), telephone: contact.phone, email: contact.email, address: pick(contact.address) }
  const sameAs = socialLinks(contact.social).map(({ href }) => href)
  return { '@type': 'Organization', 'name': pick(name), url, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value)), ...sameAs.length && { sameAs } }
}

/** schema.org breadcrumbs. Search engines want whole addresses. */
export function breadcrumbData(items: { name: string, url: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    'itemListElement': items.map(({ name, url }, index) => ({ '@type': 'ListItem', 'position': index + 1, name, 'item': url })),
  }
}
