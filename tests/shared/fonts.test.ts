import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import kept from '../../scripts/fonts/characters.json'

const folder = join(import.meta.dirname, '../../app/assets')
const TAGS = 'cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca prep CFF VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB'.split(' ')

/** The characters that a WOFF2 file can draw, read from its `cmap` table. */
function charactersIn(file: string): Set<number> {
  const data = readFileSync(join(folder, 'fonts', file))
  let at = 48
  const number = () => {
    let value = 0
    for (;;) {
      const byte = data[at++]!
      value = value * 128 + (byte & 127)
      if (byte < 128) return value
    }
  }
  let offset = 0
  let start = -1
  for (let table = 0; table < data.readUInt16BE(12); table++) {
    const flags = data[at++]!
    const known = flags & 63
    const tag = known === 63 ? data.toString('latin1', at, at += 4) : TAGS[known]
    const length = number()
    // glyf and loca are transformed unless they say version 3; other tables only when their version is not 0.
    const transformed = tag === 'glyf' || tag === 'loca' ? flags >> 6 !== 3 : flags >> 6 !== 0
    const stored = transformed ? number() : length
    if (tag === 'cmap') start = offset
    offset += stored
  }
  const cmap = brotliDecompressSync(data.subarray(at, at + data.readUInt32BE(20))).subarray(start)
  const found = new Set<number>()
  for (let index = 0; index < cmap.readUInt16BE(2); index++) {
    const table = cmap.subarray(cmap.readUInt32BE(8 + index * 8))
    if (table.readUInt16BE(0) !== 4) continue
    const segments = table.readUInt16BE(6) / 2
    for (let segment = 0; segment < segments; segment++) {
      const last = table.readUInt16BE(14 + segment * 2)
      const first = table.readUInt16BE(16 + (segments + segment) * 2)
      for (let code = first; code <= last && code !== 0xFFFF; code++) found.add(code)
    }
  }
  return found
}

const points = (ranges: string[]) => ranges.flatMap((range) => {
  const [first, last = first] = range.split('-').map(code => Number.parseInt(code, 16)) as [number, number?]
  return Array.from({ length: last! - first + 1 }, (_, index) => first + index)
})
const missing = (file: string, text: string) => {
  const drawn = charactersIn(file)
  return [...new Set(text)].filter(character => !drawn.has(character.codePointAt(0)!)).map(character => `${character} U+${character.codePointAt(0)!.toString(16)}`)
}

const PERSIAN = 'آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی' + 'ئؤأإءةۀيكىٱ' + 'ًٌٍَُِّْٰٓٔ' + '،؛؟٪٫٬ـ' + '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩' + '\u200C\u200D\u200E\u0020\u00A0' + '﷼'
const PUNCTUATION = '.:!()[]{}/\\-–—…«»‹›“”‘’\'"*+=<>%&@#_|~•·×'
const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

describe('font files', () => {
  it('draw everything that Persian and Arabic text needs', () => {
    expect(missing('estedad.woff2', PERSIAN)).toEqual([])
    expect(missing('mikhak.woff2', PERSIAN.replace(/[﷼\u200E]/g, ''))).toEqual([])
  })

  it('draw punctuation, and Latin text with its accents', () => {
    for (const file of ['estedad-punctuation.woff2', 'estedad-latin.woff2', 'mikhak.woff2']) expect(missing(file, PUNCTUATION), file).toEqual([])
    expect(missing('estedad-latin.woff2', LATIN + 'éüçñßÅœ€')).toEqual([])
    expect(missing('mikhak.woff2', LATIN)).toEqual([])
  })

  it('are used for exactly the characters they hold', () => {
    const css = readFileSync(join(folder, 'fonts.css'), 'utf8')
    for (const [file, list] of [['estedad.woff2', kept.persian], ['estedad-punctuation.woff2', kept.punctuation]] as const) {
      const range = new RegExp(`${file.replace('.', '\\.')}[^}]*unicode-range: ([^;]+);`).exec(css)![1]!
      const claimed = points(range.split(', ').map(item => item.slice(2)))
      const drawn = charactersIn(file)
      const wanted = points(list)
      expect(claimed.filter(code => !wanted.includes(code)), file).toEqual([])
      // The space belongs to the Persian file alone, or every page would load both.
      expect(wanted.filter(code => drawn.has(code) && !claimed.includes(code)), file).toEqual(file === 'estedad.woff2' ? [] : [0x20, 0xA0])
    }
  })
})
