import { normalizeDigits } from './digits'
import type { Translated } from './translated'

export interface OptionValue { key: string, label: Translated, swatch?: string }
export interface OptionChoice { key: string, name: Translated, values: OptionValue[] }

/**
 * Options that many shops need, with a key for each. Customers filter by the key, so "red" must be the same thing in
 * every product, whoever adds it and in whatever language.
 */
export const COMMON_OPTIONS: OptionChoice[] = [
  { key: 'color', name: { fa: 'رنگ', en: 'Color' }, values: [
    { key: 'black', label: { fa: 'مشکی', en: 'Black' }, swatch: '#1c1c1c' },
    { key: 'white', label: { fa: 'سفید', en: 'White' }, swatch: '#ffffff' },
    { key: 'gray', label: { fa: 'خاکستری', en: 'Gray' }, swatch: '#8a8a8a' },
    { key: 'cream', label: { fa: 'کرم', en: 'Cream' }, swatch: '#e6d5b8' },
    { key: 'brown', label: { fa: 'قهوه‌ای', en: 'Brown' }, swatch: '#7a4a2b' },
    { key: 'red', label: { fa: 'قرمز', en: 'Red' }, swatch: '#c0392b' },
    { key: 'pink', label: { fa: 'صورتی', en: 'Pink' }, swatch: '#e58fb0' },
    { key: 'orange', label: { fa: 'نارنجی', en: 'Orange' }, swatch: '#e07b2a' },
    { key: 'yellow', label: { fa: 'زرد', en: 'Yellow' }, swatch: '#e6b93d' },
    { key: 'green', label: { fa: 'سبز', en: 'Green' }, swatch: '#3f8f5a' },
    { key: 'blue', label: { fa: 'آبی', en: 'Blue' }, swatch: '#2f6fb0' },
    { key: 'navy', label: { fa: 'سرمه‌ای', en: 'Navy' }, swatch: '#1f2f56' },
    { key: 'purple', label: { fa: 'بنفش', en: 'Purple' }, swatch: '#7a4fa3' },
    { key: 'gold', label: { fa: 'طلایی', en: 'Gold' }, swatch: '#c9a13b' },
    { key: 'silver', label: { fa: 'نقره‌ای', en: 'Silver' }, swatch: '#b9bcc2' },
  ] },
  { key: 'size', name: { fa: 'اندازه', en: 'Size' }, values: [
    { key: 'small', label: { fa: 'کوچک', en: 'Small' } },
    { key: 'medium', label: { fa: 'متوسط', en: 'Medium' } },
    { key: 'large', label: { fa: 'بزرگ', en: 'Large' } },
  ] },
  { key: 'material', name: { fa: 'جنس', en: 'Material' }, values: [] },
]

const LATIN: Record<string, string> = {
  آ: 'a', ا: 'a', أ: 'a', إ: 'e', ب: 'b', پ: 'p', ت: 't', ث: 's', ج: 'j', چ: 'ch', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r',
  ز: 'z', ژ: 'zh', س: 's', ش: 'sh', ص: 's', ض: 'z', ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'gh', ک: 'k', ك: 'k', گ: 'g',
  ل: 'l', م: 'm', ن: 'n', و: 'v', ه: 'h', ة: 'h', ی: 'y', ي: 'y', ئ: 'y', ؤ: 'v', ء: '',
}

/**
 * A key made from a text: always the same one for the same text, so products agree without knowing of each other. A text
 * without letters or digits that have a Latin form, such as an emoji, gets the numbers of its characters.
 */
export function keyFromLabel(label: Translated): string {
  const text = label.en || Object.values(label).find(Boolean) || ''
  const latin = [...normalizeDigits(text).normalize('NFC')].map(char => LATIN[char] ?? char).join('')
  const clean = (value: string) => value.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return clean(latin.normalize('NFD').toLowerCase()) || clean([...text.trim()].map(char => `u${char.codePointAt(0)!.toString(16)}`).join('-'))
}

/** Like `keyFromLabel`, with a number behind it when another text has that key already: "L" and "L+" are two sizes. */
export function newKey(label: Translated, taken: readonly string[]): string {
  const key = keyFromLabel(label)
  for (let number = 1; ; number++) {
    const next = number === 1 ? key : `${key.slice(0, 36)}-${number}`
    if (!taken.includes(next)) return next
  }
}

const plain = (text: string) => normalizeDigits(text).trim().toLowerCase().replace(/[\u200C\s]+/g, ' ').replaceAll('ي', 'ی').replaceAll('ك', 'ک')

/** Finds what is already known by one of its names, in any language. */
export function findByLabel<Item extends { key: string }>(items: Item[], text: string, labelOf: (item: Item) => Translated): Item | undefined {
  const wanted = plain(text)
  return items.find(item => item.key === wanted || Object.values(labelOf(item)).some(name => name && plain(name) === wanted))
}

/** What the shop uses already comes first and wins, then the common ones it does not have. */
export function knownOptions(own: OptionChoice[]): OptionChoice[] {
  const join = <Item extends { key: string }>(first: Item[], second: Item[]) => [...first, ...second.filter(item => !first.some(({ key }) => key === item.key))]
  return join(own, COMMON_OPTIONS).map(option => ({
    ...option, values: join(option.values, COMMON_OPTIONS.find(({ key }) => key === option.key)?.values ?? []),
  }))
}
