import { normalizeDigits } from './digits'

const HALF_SPACE = '\u200C'

/**
 * One spelling for texts that people consider equal: Arabic and Persian letters (ي/ی, ك/ک, ة/ه, آ/ا),
 * all digits, vowel marks, accents and letter case. Half-spaces stay, because words are split later.
 */
export function foldText(text: string): string {
  return normalizeDigits(text)
    // Splits letters from their marks, so that removing marks turns آ into ا and é into e.
    .normalize('NFKD')
    .replace(/\p{M}|\u0640/gu, '')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ةە]/g, 'ه')
    // Invisible characters other than the half-space, such as direction marks.
    .replace(/(?!\u200C)\p{Cf}/gu, '')
}

/** The words of a text in their searchable form. A half-space separates words like a space does. */
export function searchWords(text: string): string[] {
  return foldText(text).match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Letters that people consider equal in one spelling, but still written the usual way: آ stays آ. */
function addressForm(text: string): string {
  return normalizeDigits(text)
    // Half-spaces separate words. Other invisible characters go first, as they keep a letter and its accent apart.
    .replaceAll(HALF_SPACE, ' ')
    .replace(/[\p{Cf}\u0640'’]/gu, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .normalize('NFKC')
}

/**
 * Part of an address: lowercase words joined by dashes, in any script. Empty when nothing is left. A slug gives
 * itself back, which the lookup of an address depends on.
 */
export function toSlug(text: string, maxLength = 80): string {
  // One round is almost always enough, but a round can bring together what the next one joins.
  let form = addressForm(text)
  for (let round = 0; round < 5; round++) form = addressForm(form)
  let slug = ''
  for (const word of form.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []) {
    const next = slug ? `${slug}-${word}` : word
    if (next.length > maxLength) return slug || cutWord(word, maxLength)
    slug = next
  }
  return slug
}

/** Cuts between whole characters, never through an accent or a letter outside the basic range. */
function cutWord(word: string, maxLength: number): string {
  let cut = ''
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(word)) {
    if (cut.length + segment.length > maxLength) break
    cut += segment
  }
  return cut
}
