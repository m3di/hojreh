import { describe, expect, it } from 'vitest'
import { newPassword } from '../../app/utils/password'
import { parseDecimal } from '../../shared/digits'
import { findByLabel, keyFromLabel, newKey } from '../../shared/options'
import { moneyInputText, parseMoney } from '../../shared/money'

describe('amounts typed by a person', () => {
  it.each([
    ['۱۲۰۰۰۰', 1_200_000], ['۱۲۰٬۰۰۰', 1_200_000], ['١٢٠٠٠٠', 1_200_000], ['120,000', 1_200_000], [' ۱۲۰ ', 1200], ['0', 0],
    ['۱۲۰٬۰۰۰ تومان', 1_200_000], ['120,000 Toman', 1_200_000], ['\u200F۱۲۰٬۰۰۰\u200F\u00A0تومان\u200F', 1_200_000], ['\u2068120,000\u2069', 1_200_000],
    // The text says which unit it is in.
    ['۱٬۲۰۰٬۰۰۰ ریال', 1_200_000],
  ])('reads %s toman as %i rial', (text, amount) => expect(parseMoney(text, 'toman')?.amount).toBe(amount))
  it.each(['', 'رایگان', 'تومان', '۱۲٫۵', '-۵', '۱۲۰ هزار تومان', '۱۲٬۰۰', '99999999999999999'])('does not guess at "%s"', text => expect(parseMoney(text, 'toman')).toBeNull())
  it('takes rial as rial', () => expect(parseMoney('۱۲۰۰', 'rial')?.amount).toBe(1200))
  it.each(['fa', 'en'] as const)('shows in %s what it can read again', (language) => {
    for (const unit of ['toman', 'rial'] as const) {
      expect(parseMoney(moneyInputText(12_345_670, { language, unit }), unit)?.amount).toBe(12_345_670)
    }
  })
})

it.each([['۱۲٫۵', 12.5], ['12.5', 12.5], ['۱۲/۵', 12.5], ['-۳', -3], ['1.2.3', null], ['ده', null], ['', null]])('reads the number "%s"', (text, value) => {
  expect(parseDecimal(text)).toBe(value)
})

describe('passwords for others', () => {
  it('are long, in groups, and never the same', () => {
    const all = Array.from({ length: 50 }, () => newPassword())
    for (const password of all) expect(password).toMatch(/^([a-hjkmnp-z2-9]{5}-){3}[a-hjkmnp-z2-9]{5}$/)
    expect(new Set(all)).toHaveLength(50)
  })
  it('skip bytes that would make some letters likelier', () => {
    let first = true
    expect(newPassword((bytes) => {
      const value = first ? 255 : 0
      first = false
      return bytes.fill(value)
    })).toBe('aaaaa-aaaaa-aaaaa-aaaaa')
  })
})

describe('keys of options', () => {
  it('are made of any text, also of one without letters', () => {
    expect(keyFromLabel({ fa: 'قهوه‌ای' })).toMatch(/^[a-z-]+$/)
    expect(keyFromLabel({ fa: '🔴' })).toBe('u1f534')
    expect(keyFromLabel({ fa: '🔴' })).not.toBe(keyFromLabel({ fa: '🔵' }))
  })
  it('differ for different texts, so that no value replaces another', () => {
    expect(newKey({ en: 'L+' }, ['l', 'l-2'])).toBe('l-3')
    expect(findByLabel([{ key: 'l', label: { en: 'L' } }], 'L+', item => item.label)).toBeUndefined()
  })
})
