import { findOrderPath, homePath, productsPath, searchPath } from '#shared/paths'
import type { ShopLink } from '~~/server/operations/storefront/links'

/**
 * Gives links without a text of their own the name of the page they lead to. Any other address of the shop shows as it is:
 * a link that silently disappears is worse than one that asks for a text.
 */
export function useLinkNames() {
  const { t, language } = useLanguage()
  const nameOf = (href: string) => {
    switch (href.split(/[?#]/)[0]!.replace(/\/$/, '')) {
      case homePath(language.value): return t('shop.home')
      case productsPath(language.value): return t('shop.products.all')
      case searchPath(language.value): return t('shop.search')
      case findOrderPath(language.value): return t('shop.order.track')
      // Kept in its own direction, or Persian would move the slash to the other end.
      default: return `\u2066${href}\u2069`
    }
  }
  return (links: ShopLink[] = []) => links.map(({ label, href }) => ({ href, label: label || nameOf(href) }))
}
