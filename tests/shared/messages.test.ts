import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import enPanel from '../../i18n/en/panel'
import enShop from '../../i18n/en/shop'
import faPanel from '../../i18n/fa/panel'
import faShop from '../../i18n/fa/shop'
import { ERROR_STATUS } from '../../server/operations/errors'

const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()

it('has every key in one area file only', () => {
  for (const [surface, merged] of [['shop', faShop], ['panel', faPanel]] as const) {
    const folder = join(import.meta.dirname, '../../i18n/fa', surface)
    const files = readdirSync(folder).filter(file => file.endsWith('.json'))
    const keys = files.flatMap(file => Object.keys(JSON.parse(readFileSync(join(folder, file), 'utf8'))))
    // Fewer merged keys means a duplicate, or an area file that `index.ts` does not list.
    expect(Object.keys(merged).sort(), surface).toEqual(keys.sort())
  }
})

it.each([['shop', faShop, enShop], ['panel', faPanel, enPanel]])('%s messages match in both languages', (_area, fa, en) => {
  expect(Object.keys(fa)).toEqual(Object.keys(en))
  for (const [key, text] of Object.entries(fa)) {
    expect(text, key).not.toBe('')
    expect(placeholders(text), key).toEqual(placeholders((en as Record<string, string>)[key]!))
  }
})

it('has a text for every error code', () => {
  for (const code of Object.keys(ERROR_STATUS)) expect(faPanel).toHaveProperty([`errors.${code}`])
})
