import type { Language } from '#shared/languages'
import type { MenuItem } from './useStorefront'

const useMenus = () => useState<Partial<Record<Language, MenuItem[]>>>('menus', () => ({}))

/** The visible categories in the language of the page. Filled by the `language` middleware before a page opens. */
export function useMenu() {
  const menus = useMenus()
  const { language } = useLanguage()
  return computed(() => menus.value[language.value] ?? [])
}

export async function loadMenu(language: Language): Promise<void> {
  const menus = useMenus()
  if (menus.value[language]) return
  const request = useRequestFetch()
  // A shop without its menu is better than no shop. The next page tries again.
  const loaded = await request('/api/storefront/menu', { query: { language } }).catch(() => null)
  if (loaded) menus.value = { ...menus.value, [language]: loaded.categories }
}

/** The category with this address and everything above it, from the top down. */
export function menuPath(items: MenuItem[], slug: string): MenuItem[] {
  for (const item of items) {
    if (item.slug === slug) return [item]
    const below = menuPath(item.children, slug)
    if (below.length) return [item, ...below]
  }
  return []
}
