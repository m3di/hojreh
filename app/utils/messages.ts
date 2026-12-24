import { localizeDigits } from '#shared/digits'
import type { Language } from '#shared/languages'
import type panel from '~~/i18n/fa/panel'
import type shop from '~~/i18n/fa/shop'

/** Panel text is loaded separately, so it never reaches storefront visitors. */
export type MessageArea = 'shop' | 'panel'
export type MessageKey = keyof typeof shop | keyof typeof panel

type Messages = Record<string, string>

const files: Record<Language, Record<MessageArea, () => Promise<{ default: Messages }>>> = {
  fa: { shop: () => import('~~/i18n/fa/shop'), panel: () => import('~~/i18n/fa/panel') },
  en: { shop: () => import('~~/i18n/en/shop'), panel: () => import('~~/i18n/en/panel') },
}

/** Message files are the same for everyone, so sharing them between requests is safe. */
const loaded = new Map<string, Messages>()

export async function loadMessages(language: Language, area: MessageArea): Promise<void> {
  const id = `${language}/${area}`
  if (loaded.has(id)) return
  loaded.set(id, (await files[language][area]()).default)
}

/** The panel shares components with the shop, so it needs both files. The shop never loads panel text. */
export async function loadPanelMessages(language: Language): Promise<void> {
  await Promise.all([loadMessages(language, 'panel'), loadMessages(language, 'shop')])
}

/** Whether a text exists, for keys that are put together from data such as the name of a section. */
export function hasMessage(key: string): key is MessageKey {
  return [...loaded.values()].some(messages => Object.hasOwn(messages, key))
}

/**
 * The text for a key, or the key itself when it is missing. `{name}` placeholders are filled in: numbers
 * in the language's digits, text isolated so that a Latin name or code cannot disturb a Persian sentence.
 */
export function translate(language: Language, key: MessageKey, values: Record<string, string | number> = {}): string {
  const text = loaded.get(`${language}/shop`)?.[key] ?? loaded.get(`${language}/panel`)?.[key]
  if (text === undefined) {
    if (import.meta.dev) console.warn(`Missing message ${language}: ${key}`)
    return key
  }
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = values[name]
    if (value === undefined) return placeholder
    return typeof value === 'number' ? localizeDigits(String(value), language) : `\u2068${value}\u2069`
  })
}
