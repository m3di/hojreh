import type { Language } from './languages'

const PERSIAN_ZERO = 0x06F0
const ARABIC_ZERO = 0x0660

/** Replaces Persian and Arabic-Indic digits with ASCII ones and leaves everything else alone. */
export function normalizeDigits(text: string): string {
  return text.replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (char) => {
    const code = char.charCodeAt(0)
    return String(code - (code >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_ZERO))
  })
}

/** Marks for the direction of text and other invisible characters. They come along when something is copied from a page or a chat. */
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u061C]/g
const typedText = (text: string) => normalizeDigits(text).replace(INVISIBLE, '').trim()

/**
 * Reads a whole number typed by a person: any digits, with optional thousands separators.
 * Returns null when the text is not exactly one safe integer.
 */
export function parseInteger(text: string): number | null {
  const ascii = typedText(text)
  if (!/^-?(?:\d+|\d{1,3}(?:[,٬،\u00A0\u202F ]\d{3})+)$/.test(ascii)) return null
  const value = Number(ascii.replace(/[^\d-]/g, ''))
  return Number.isSafeInteger(value) ? value : null
}

/** Shows digits the way the language writes them, for text that is not a formatted number. */
export function localizeDigits(text: string, language: Language): string {
  if (language !== 'fa') return text
  return text.replace(/\d/g, digit => String.fromCharCode(PERSIAN_ZERO + Number(digit)))
}

/** Reads a number that may have a fraction, such as `12.5` or `۱۲٫۵`. Null when the text is not exactly one number. */
export function parseDecimal(text: string): number | null {
  const ascii = typedText(text).replace(/[٫/]/, '.').replace(/^[−–]/, '-')
  return /^-?\d{1,15}(?:\.\d{1,6})?$/.test(ascii) ? Number(ascii) : null
}
