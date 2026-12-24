import { describe, expect, it } from 'vitest'
import { newPassword } from '../../app/utils/password'
import { parseDecimal } from '../../shared/digits'
import { moneyInputText, parseMoney } from '../../shared/money'

describe('amounts typed by a person', () => {
  it.each([
    ['۱۲۰۰۰۰', 1_200_000], ['۱۲۰٬۰۰۰', 1_200_000], ['١٢٠٠٠٠', 1_200_000], ['120,000', 1_200_000], [' ۱۲۰ ', 1200], ['0', 0],
  ])('reads %s toman as %i rial', (text, amount) => expect(parseMoney(text, 'toman')?.amount).toBe(amount))
  it.each(['', 'رایگان', '۱۲٫۵', '-۵', '۱۲۰ تومان', '۱۲٬۰۰', '99999999999999999'])('does not guess at "%s"', text => expect(parseMoney(text, 'toman')).toBeNull())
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
