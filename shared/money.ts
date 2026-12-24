import { LANGUAGES } from './languages'
import { parseInteger } from './digits'
import type { Language } from './languages'

/** An integer in the currency's smallest unit. Iranian amounts are always stored in rial. */
export interface Money {
  amount: number
  currency: 'IRR'
}

export type MoneyUnit = 'rial' | 'toman'

const RIALS_PER: Record<MoneyUnit, number> = { rial: 1, toman: 10 }

/** Currency names are locale data, needed on the server too, so they live here and not in the messages. */
const UNIT_NAMES: Record<Language, Record<MoneyUnit, string>> = {
  fa: { rial: 'ریال', toman: 'تومان' },
  en: { rial: 'Rial', toman: 'Toman' },
}

export function moneyUnitName(unit: MoneyUnit, language: Language): string {
  return UNIT_NAMES[language][unit]
}

/** Formats an amount with its unit. Rials that do not divide into tomans are shown, never dropped. */
export function formatMoney(money: Money, options: { language: Language, unit: MoneyUnit }): string {
  if (!Number.isSafeInteger(money.amount)) throw new RangeError('Money amounts must be safe integers')
  const number = new Intl.NumberFormat(LANGUAGES[options.language].locale, { maximumFractionDigits: 1 })
    .format(money.amount / RIALS_PER[options.unit])
  return `${number}\u00A0${UNIT_NAMES[options.language][options.unit]}`
}

/** Units as people write them behind an amount, when they paste a price from elsewhere. */
const WRITTEN: [MoneyUnit, RegExp][] = [['toman', /(?:تومان|تومن|tomans?)$/i], ['rial', /(?:ریال|ريال|﷼|rials?|irr)$/i]]

/** Reads an amount in rial, or null when it is not a whole amount. It is in `unit`, unless the text itself names one. */
export function parseMoney(text: string, unit: MoneyUnit): Money | null {
  const trimmed = text.replace(/[\s\p{Cf}]+$/u, '')
  const [named, pattern] = WRITTEN.find(([, name]) => name.test(trimmed)) ?? [unit, /$/]
  const value = parseInteger(trimmed.replace(pattern, ''))
  if (value === null || value < 0) return null
  const amount = value * RIALS_PER[named]
  return Number.isSafeInteger(amount) ? { amount, currency: 'IRR' } : null
}

/** An amount as text for an input field: in `unit`, with separators but without the unit's name. */
export function moneyInputText(amount: number, options: { language: Language, unit: MoneyUnit }): string {
  return new Intl.NumberFormat(LANGUAGES[options.language].locale, { maximumFractionDigits: 1 }).format(amount / RIALS_PER[options.unit])
}
