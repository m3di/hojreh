import type { Language } from '#shared/languages'

/** Which language of the shop's texts a form shows. Shared by the whole panel, so it stays when the page changes. */
export function useContentLanguage() {
  const shop = useShop()
  const { language } = useLanguage()
  const chosen = useState<Language | null>('content-language', () => null)
  const languages = computed(() => {
    const { default: first, enabled } = shop.value.settings.languages
    return [first, ...enabled.filter(code => code !== first)]
  })
  return {
    languages,
    current: computed<Language>({
      get: () => {
        const wanted = chosen.value ?? language.value
        return languages.value.includes(wanted) ? wanted : languages.value[0]!
      },
      set: value => void (chosen.value = value),
    }),
  }
}
