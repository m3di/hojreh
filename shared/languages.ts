/** Interface languages that ship with Hojreh. A shop enables one or more of them. */
export const LANGUAGES = {
  fa: { name: 'فارسی', dir: 'rtl', locale: 'fa-IR' },
  en: { name: 'English', dir: 'ltr', locale: 'en-US' },
} as const

export type Language = keyof typeof LANGUAGES

export const LANGUAGE_CODES = Object.keys(LANGUAGES) as [Language, ...Language[]]

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(LANGUAGES, value)
}
