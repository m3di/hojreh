import { expect, it } from 'vitest'
import { visibleText } from '../../shared/visible-text'

it('leaves ordinary text alone', () => {
  for (const text of ['می‌خواهم ❤️\n👩‍👧', 'Paid\ttwice, 100%', 'ی ي ۱۲']) expect(visibleText(text)).toBe(text)
})

it('shows characters that hide or turn text', () => {
  expect(visibleText('paid \u202Eton\u202C')).toBe('paid [U+202E]ton[U+202C]')
  expect(visibleText('a\u0000b\u200Bc\u2066d\uFEFFe\u2028f\u061Cg\u{E0041}h\u3164')).toBe('a[U+0000]b[U+200B]c[U+2066]d[U+FEFF]e[U+2028]f[U+061C]g[U+E0041]h[U+3164]')
})
