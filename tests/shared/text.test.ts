import { describe, expect, it } from 'vitest'
import { formatDate } from '../../shared/dates'
import { localizeDigits, normalizeDigits, parseInteger } from '../../shared/digits'
import { mergePatch } from '../../shared/merge-patch'
import { formatMoney, parseMoney } from '../../shared/money'
import { pickTranslation } from '../../shared/translated'

describe('digits', () => {
  it('turns Persian and Arabic digits into ASCII and leaves the rest', () => {
    expect(normalizeDigits('۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩ کد A7')).toBe('0123456789 0123456789 کد A7')
  })

  it.each([
    ['۱۲۳', 123], ['۱٬۲۳۴٬۵۶۷', 1234567], ['1,234', 1234], ['۱۲،۰۰۰', 12000], [' -٥ ', -5], ['0', 0],
  ])('reads %s', (text, value) => expect(parseInteger(text)).toBe(value))

  it.each(['', '-', '1.5', '۱٫۵', '12,34', '1e5', '0x10', '99999999999999999999', 'ده'])('refuses %s', text =>
    expect(parseInteger(text)).toBeNull())

  it('writes digits for the language', () => {
    expect(localizeDigits('P-142', 'fa')).toBe('P-۱۴۲')
    expect(localizeDigits('P-142', 'en')).toBe('P-142')
  })
})

describe('money', () => {
  const money = (amount: number) => ({ amount, currency: 'IRR' as const })

  it('stores rial and shows toman', () => {
    expect(formatMoney(money(12_345_670), { language: 'fa', unit: 'toman' })).toBe('۱٬۲۳۴٬۵۶۷\u00A0تومان')
    expect(formatMoney(money(12_345_670), { language: 'en', unit: 'toman' })).toBe('1,234,567\u00A0Toman')
    expect(formatMoney(money(12_345_670), { language: 'en', unit: 'rial' })).toBe('12,345,670\u00A0Rial')
  })

  it('does not hide rials that are not whole tomans', () => {
    expect(formatMoney(money(15), { language: 'en', unit: 'toman' })).toBe('1.5\u00A0Toman')
  })

  it('refuses fractions and unsafe numbers', () => {
    expect(() => formatMoney(money(1.5), { language: 'en', unit: 'rial' })).toThrow(RangeError)
    expect(() => formatMoney(money(2 ** 53), { language: 'en', unit: 'rial' })).toThrow(RangeError)
  })

  it('reads what a person types and gives rial back', () => {
    expect(parseMoney('۱۲۵٬۰۰۰', 'toman')).toEqual(money(1_250_000))
    expect(parseMoney('125000', 'rial')).toEqual(money(125_000))
    expect(parseMoney('-1', 'toman')).toBeNull()
    expect(parseMoney('9007199254740991', 'toman')).toBeNull()
  })
})

describe('dates', () => {
  // 21 March 2026, 20:30 UTC is already 22 March, 2 Farvardin 1405, in Tehran.
  const at = '2026-03-21T20:30:00Z'

  it('shows the Jalali calendar in the shop\'s time zone', () => {
    expect(formatDate(at, { language: 'fa', calendar: 'jalali', timeZone: 'Asia/Tehran' })).toBe('۲ فروردین ۱۴۰۵')
    expect(formatDate(at, { language: 'fa', calendar: 'jalali', timeZone: 'UTC' })).toBe('۱ فروردین ۱۴۰۵')
  })

  it('shows either calendar in English', () => {
    expect(formatDate(at, { language: 'en', calendar: 'jalali', timeZone: 'Asia/Tehran' })).toContain('Farvardin 2, 1405')
    expect(formatDate(at, { language: 'en', calendar: 'gregorian', timeZone: 'Asia/Tehran' })).toBe('March 22, 2026')
  })
})

describe('translated text', () => {
  it('falls back to the default language, then to any', () => {
    expect(pickTranslation({ fa: 'سلام', en: 'Hi' }, 'en', 'fa')).toBe('Hi')
    expect(pickTranslation({ fa: 'سلام' }, 'en', 'fa')).toBe('سلام')
    expect(pickTranslation({ en: 'Hi', fa: '' }, 'fa', 'fa')).toBe('Hi')
    expect(pickTranslation({}, 'fa', 'fa')).toBe('')
  })
})

describe('merge patch', () => {
  it('merges objects, replaces lists and removes nulls without touching its input', () => {
    const target = { a: { b: 1, c: 2 }, list: [1, 2] }
    expect(mergePatch(target, { a: { b: null, d: 3 }, list: [3] })).toEqual({ a: { c: 2, d: 3 }, list: [3] })
    expect(target).toEqual({ a: { b: 1, c: 2 }, list: [1, 2] })
  })

  it('cannot reach the prototype', () => {
    mergePatch({}, JSON.parse('{"__proto__":{"polluted":true}}'))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})
