import { z } from 'zod'
import { LANGUAGE_CODES } from './languages'
import type { Language } from './languages'

/** Shop content in several languages: `{ fa: '…', en: '…' }`. Missing languages are simply absent. */
export type Translated = Partial<Record<Language, string>>

/** Schema for a translated text field. Unknown languages are rejected. */
export function translatedText(maxLength = 500) {
  return z.partialRecord(z.enum(LANGUAGE_CODES), z.string().trim().max(maxLength))
}

/** The text in `language`, or the shop's default language, or any language that has one. */
export function pickTranslation(value: Translated, language: Language, fallback: Language): string {
  return value[language] || value[fallback] || Object.values(value).find(Boolean) || ''
}
