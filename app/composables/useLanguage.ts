import { formatDate } from '#shared/dates'
import type { DateFormat } from '#shared/dates'
import { isLanguage, LANGUAGES } from '#shared/languages'
import type { Language } from '#shared/languages'
import { formatMoney } from '#shared/money'
import type { Money } from '#shared/money'
import { pickTranslation } from '#shared/translated'
import type { Translated } from '#shared/translated'
import { translate } from '~/utils/messages'
import type { MessageKey } from '~/utils/messages'

/** Text, dates and money in the language of the current page. */
export function useLanguage() {
  const shop = useShop()
  const route = useRoute()
  const panelLanguage = usePanelLanguage()

  const fallback = computed<Language>(() => shop.value?.settings.languages.default ?? 'fa')
  const language = computed<Language>(() => {
    if (isPanelPath(route.path)) return panelLanguage.value
    return isLanguage(route.params.lang) ? route.params.lang : fallback.value
  })

  return {
    language,
    dir: computed(() => LANGUAGES[language.value].dir),
    /** Interface text from the message files. */
    t: (key: MessageKey, values?: Record<string, string | number>) => translate(language.value, key, values),
    /** Shop content in this language, or the shop's default one. */
    pick: (value: Translated) => pickTranslation(value, language.value, fallback.value),
    date: (value: Date | string | number, options: Pick<DateFormat, 'time'> = {}) => formatDate(value, {
      language: language.value, calendar: shop.value.settings.calendar, timeZone: shop.value.settings.timeZone, ...options,
    }),
    /** Several names in one line, without the empty ones. */
    listed: (names: string[]) => names.filter(Boolean).join(language.value === 'fa' ? '، ' : ', '),
    /** Put the result in `<bdi>` when it stands inside other text. */
    money: (value: Money) => formatMoney(value, { language: language.value, unit: shop.value.settings.currency.display }),
  }
}

export function isPanelPath(path: string): boolean {
  return /^\/panel(?:\/|$)/i.test(path)
}

/** The panel has no language in its address, so each person's choice is kept in a cookie. */
export function usePanelLanguage() {
  const shop = useShop()
  const cookie = useCookie<string | null>('hojreh-panel-language', { maxAge: 31536000, sameSite: 'lax', default: () => null })
  const chosen = useState<Language>('panel-language', () =>
    isLanguage(cookie.value) ? cookie.value : shop.value?.settings.languages.default ?? 'fa')
  return computed<Language>({
    get: () => chosen.value,
    set: (value) => {
      chosen.value = value
      cookie.value = value
    },
  })
}
