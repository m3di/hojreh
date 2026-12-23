import { describe, expect, it } from 'vitest'
import { parseReference } from '../../shared/references'
import { searchWords, toSlug } from '../../shared/search'

describe('searchWords', () => {
  it.each([
    ['كيف چرمي', 'کیف چرمی'],
    ['می‌شود', 'می شود'],
    ['۱۲۳ ٤٥٦', '123 456'],
    ['آبِی', 'ابی'],
    ['Café', 'cafe'],
    ['مـــاگ', 'ماگ'],
    ['قهوة', 'قهوه'],
    ['\u200Fماگ\u200E', 'ماگ'],
  ])('reads %j like %j', (written, same) => {
    expect(searchWords(written)).toEqual(searchWords(same))
  })
})

describe('toSlug', () => {
  it.each([
    ['ماگ سرامیكي', 'ماگ-سرامیکی'],
    ['نیم‌بوت زنانه', 'نیم-بوت-زنانه'],
    ['  Men\'s Shirt (Blue) ', 'mens-shirt-blue'],
    ['کد ۱۲', 'کد-12'],
    ['آب', 'آب'],
    ['../..//?', ''],
  ])('makes %j into %j', (text, slug) => expect(toSlug(text)).toBe(slug))

  it('cuts at a word, and gives itself back', () => {
    const slug = toSlug('one two three', 9)
    expect(slug).toBe('one-two')
    expect(toSlug('x'.repeat(200))).toHaveLength(80)
    expect(toSlug(toSlug('کفش نیم‌بوت آبی ۳'))).toBe(toSlug('کفش نیم‌بوت آبی ۳'))
  })
})

it('gives every slug back, whatever it is made of', () => {
  const odd = ['e\u200D\u0301', 'İstanbul', 'ΑΣ', 'ﷺ x', 'ﻙﺘﺎب', '𝒜𝓑', 'ǅ', '①②', 'e\u200C\u0301', 'क\u094D\u200Dष', '\u0649\u0654', 'ａ－ｂ', 'ß', 'a\u0640\u0301', '👩‍👩‍👧 family', '\u0344x']
  for (const text of odd) expect(toSlug(toSlug(text)), JSON.stringify(text)).toBe(toSlug(text))
  // A fixed sequence of numbers, so that a failure can be repeated.
  let seed = 7
  const next = (limit: number) => (seed = seed * 48_271 % 2_147_483_647) % limit
  const letters = [...'aé\u0301\u0300\u200D\u200C\u0640\u0654\u0649\u064A\u0643\u0627\u0653كی İΣ-1۲\uFB01\u1E9B\u0323\u110B\u1161\u11A8𝒜👩']
  for (let round = 0; round < 20_000; round++) {
    const text = Array.from({ length: 1 + next(12) }, () => letters[next(letters.length)]).join('')
    const slug = toSlug(text, 8)
    expect(slug.length).toBeLessThanOrEqual(8)
    if (toSlug(slug, 200) !== slug || !slug.isWellFormed()) expect.fail(`${JSON.stringify(text)} gives ${JSON.stringify(slug)}`)
  }
})

it('reads references in any digits and letter case, and nothing else', () => {
  expect([parseReference('P', 'p-۱۲'), parseReference('P', ' P-142 ')]).toEqual([12, 142])
  for (const wrong of ['V-1', 'P-0', 'P-1x', '12', 'P-9999999999', 'P--1']) expect(parseReference('P', wrong)).toBeNull()
})
