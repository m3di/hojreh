import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { sections } from '../../app/sections'
import { readDocument } from '../../shared/documents'
import { settingsDocument } from '../../shared/settings'
import { DEFAULT_THEME_STYLE, themeCss } from '../../shared/theme/css'
import { COLOR_ROLES } from '../../shared/theme/palette'
import { themeDocument, themeJsonSchema, themeSchema } from '../../shared/theme/schema'

describe('theme schema', () => {
  it('fills a complete theme from nothing', () => {
    expect(themeSchema.parse({})).toMatchObject({
      schemaVersion: 1,
      style: { mode: 'system' },
      variants: { header: { height: 'regular', menuButton: 'before-brand', categories: 'menu' } },
      composition: { home: { sections: [] } },
    })
  })

  it.each([
    { extra: 1 }, { style: { extra: 1 } }, { variants: { header: { extra: 1 } } }, { composition: { home: { extra: 1 } } },
    { style: { palette: { overrides: { light: { unknown: '#000000' } } } } },
    { composition: { home: { sections: [{ id: 'a', type: 'rich-text', settings: { extra: 1 } }] } } },
  ])('rejects unknown keys: %j', theme => expect(themeSchema.safeParse(theme).success).toBe(false))

  it('rejects colors that are not plain hex, so no CSS can be injected', () => {
    for (const brand of ['red', '#12345', '#123456;}', 'url(x)']) {
      expect(themeSchema.safeParse({ style: { palette: { brand } } }).success).toBe(false)
    }
  })

  it('accepts every header combination except categories hidden in a menu without a button', () => {
    for (const height of ['compact', 'regular', 'tall']) {
      for (const menuButton of ['before-brand', 'after-brand', 'end', 'none']) {
        for (const categories of ['menu', 'inline', 'strip']) {
          const valid = themeSchema.safeParse({ variants: { header: { height, menuButton, categories } } }).success
          expect(valid).toBe(!(menuButton === 'none' && categories === 'menu'))
        }
      }
    }
  })

  it('reads a document from before the options for cards, footer and product pages, which then stay off', () => {
    const now = themeSchema.parse({ variants: { mobileBar: 'tabs' } })
    const { footerColumns, footerSeals, cardButton, newBadgeDays, productFacts, productBlocks, ...before } = now.variants
    const { modeButton, phoneMenuButton, ...header } = before.header
    expect(themeSchema.parse({ ...now, variants: { ...before, header } })).toEqual(now)
    expect({ footerColumns, footerSeals, cardButton, newBadgeDays, productFacts, productBlocks, modeButton, phoneMenuButton }).toEqual({
      footerColumns: [], footerSeals: [], cardButton: 'full', newBadgeDays: 0, productFacts: [], productBlocks: [], modeButton: false, phoneMenuButton: true,
    })
  })

  it('takes a trust seal as addresses and never as code', () => {
    const seal = (value: object) => themeSchema.safeParse({ variants: { footerSeals: [value] } })
    const link = 'https://trustseal.enamad.ir/?id=1&amp;Code=x'
    expect(seal({ link, imageAddress: 'https://trustseal.enamad.ir/logo.aspx?id=1&Code=x' }).data?.variants.footerSeals[0]).toMatchObject({
      link: 'https://trustseal.enamad.ir/?id=1&Code=x', imageAddress: 'https://trustseal.enamad.ir/logo.aspx?id=1&Code=x', image: null,
    })
    for (const bad of ['<a href="https://example.com">', 'http://example.com', 'javascript:alert(1)', '//example.com', 'https://example.com/" onload="x', 'https://a@example.com', 'https://[', 'https://%', 'https://a.example:99999/', 'https://example.com/\u202Egpj', '']) {
      expect(seal({ link: bad }).success, bad).toBe(false)
      expect(seal({ link, imageAddress: bad }).success, bad).toBe(false)
    }
  })

  it('refuses a link that is no whole address', () => {
    const button = (link: string) => themeSchema.safeParse({ variants: { headerLinks: [{ label: { en: 'Out' }, link }] } }).success
    expect(['https://[', 'https://%', 'https://a.example:99999/'].map(button)).toEqual([false, false, false])
    expect(['https://example.com/a?b=1', '/products?max=7000000', 'C-3'].map(button)).toEqual([true, true, true])
  })

  it('refuses two sections with one id', () => {
    const section = { id: 'about', type: 'rich-text', settings: {} }
    expect(themeSchema.safeParse({ composition: { home: { sections: [section, section] } } }).success).toBe(false)
  })

  it('has a valid sample for every section', () => {
    for (const { type, sample } of sections) {
      const theme = { composition: { home: { sections: [{ id: 'sample', type, settings: sample }] } } }
      expect(themeSchema.safeParse(theme).error, type).toBeUndefined()
    }
  })

  it('is readable as JSON schema', () => {
    const schema = JSON.stringify(themeJsonSchema())
    for (const word of ['before-brand', 'strip', 'rich-text', 'primary-soft']) expect(schema).toContain(word)
  })
})

describe('theme CSS', () => {
  it('has light colors first, and dark ones both when chosen and when the device asks', () => {
    const css = themeCss(DEFAULT_THEME_STYLE)
    expect(css).toMatch(/^:root\{color-scheme:light;/)
    expect(css).toContain(':root[data-mode=dark]{color-scheme:dark;')
    expect(css).toContain('@media(prefers-color-scheme:dark){:root[data-mode=system]{color-scheme:dark;')
    expect(css).not.toMatch(/undefined|[<>]/)
  })
})

describe('stored documents', () => {
  it('gives the defaults when nothing is stored', () => {
    expect(readDocument(themeDocument, undefined)).toEqual(themeSchema.parse({}))
  })

  it('runs each missing step in order, and fails loudly when one is missing', () => {
    const definition = {
      name: 'example',
      version: 3,
      schema: z.strictObject({ schemaVersion: z.literal(3), title: z.string() }),
      migrations: {
        1: ({ name, ...doc }: Record<string, unknown>) => ({ ...doc, heading: name }),
        2: ({ heading, ...doc }: Record<string, unknown>) => ({ ...doc, title: `${heading}!` }),
      },
    }
    expect(readDocument(definition, { schemaVersion: 1, name: 'Shop' })).toEqual({ schemaVersion: 3, title: 'Shop!' })
    expect(() => readDocument({ ...definition, version: 4 }, { schemaVersion: 3, title: 'x' })).toThrow('No migration for example from version 3')
  })

  it('has a step from every older version of the real documents', () => {
    for (const { version, migrations } of [themeDocument, settingsDocument]) {
      expect(Object.keys(migrations).map(Number)).toEqual(Array.from({ length: version - 1 }, (_, index) => index + 1))
    }
  })

  it('repairs any number of unreadable parts without touching the original', () => {
    const badColors = Object.fromEntries(COLOR_ROLES.map(role => [role, 'oklch(1 0 0)']))
    const good = { id: 'about', type: 'rich-text', settings: {} }
    const stored = {
      schemaVersion: 2,
      ...Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`new${index}`, index])),
      style: { palette: { overrides: { light: badColors, dark: badColors } }, radius: 'none' },
      variants: { header: { menuButton: 'none' }, basket: 'page' },
      // Each fails alone: a missing id takes the whole section with it.
      composition: { home: { sections: Array.from({ length: 40 }, (_, index) => index === 20 ? good : { type: 'rich-text', settings: {} }) } },
    }
    const original = structuredClone(stored)
    const theme = readDocument(themeDocument, stored)
    expect(stored).toEqual(original)
    expect(theme.style).toMatchObject({ radius: 'none', palette: { overrides: { light: {} } } })
    expect(theme.variants).toMatchObject({ header: { menuButton: 'before-brand' }, basket: 'page' })
    expect(theme.composition.home.sections.map(section => section.id)).toEqual(['about'])
  })

  it.each([
    'text', 5, null, [], { schemaVersion: 'x' }, { schemaVersion: 0 }, {}, { schemaVersion: 7, style: 'x', variants: null, composition: [] },
  ])('gives a usable theme for %j', (stored) => {
    expect(themeSchema.safeParse(readDocument(themeDocument, stored)).success).toBe(true)
  })

  it('keeps what it understands of a document from a newer release', () => {
    const theme = readDocument(themeDocument, {
      schemaVersion: 9,
      style: { mode: 'dark', radius: 'wavy', glow: true },
      composition: { home: { sections: [
        { id: 'new', type: 'not-yet-known', settings: {} },
        { id: 'about', type: 'rich-text', settings: { heading: { en: 'About' } } },
      ] } },
    })
    expect(theme.style).toMatchObject({ mode: 'dark', radius: 'medium' })
    expect(theme.composition.home.sections.map(section => section.id)).toEqual(['about'])
  })
})
