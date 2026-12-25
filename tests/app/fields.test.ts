import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { allFields, humanize, readForm, readSections } from '../../app/forms/fields'
import type { Field, JsonSchema } from '../../app/forms/fields'
import { changePatch, clashes, copy, faultProblems, findFaults, isMoved, moveItem, rebase, startValue, submitForm, toInput } from '../../app/forms/values'
import { sections } from '../../app/sections'
import { drivers } from '../../server/drivers/registry'
import { translatedText } from '../../shared/translated'
import { themeJsonSchema, themeSchema } from '../../shared/theme/schema'

const formOf = (shape: z.ZodRawShape) => readForm(z.toJSONSchema(z.strictObject(shape), { io: 'input' }) as JsonSchema)
const fieldOf = (schema: z.ZodType) => formOf({ it: schema }).fields[0]!

/** A reference as documents keep it. */
const stored = (prefix: string) => z.string().regex(new RegExp(`^${prefix}-[1-9]\\d{0,8}$`))

it('sees when the secrets of a driver would go to another address', () => {
  const form = formOf({ apiUrl: z.string().optional(), note: z.string().optional() })
  const moved = (before: object, after: object) => isMoved(form, ['apiUrl'], { ...startValue(form) as object, ...before }, { ...startValue(form) as object, ...after })
  expect(moved({}, { apiUrl: 'https://a.example' })).toBe(true)
  expect(moved({ apiUrl: 'https://a.example' }, { apiUrl: 'https://b.example' })).toBe(true)
  expect(moved({ apiUrl: 'https://a.example' }, { apiUrl: '' })).toBe(true)
  expect(moved({}, { apiUrl: '', note: 'x' })).toBe(false)
})

describe('reading a schema', () => {
  it.each<[string, z.ZodType, Partial<Field>]>([
    ['a short text', z.string().max(80), { kind: 'text', multiline: false, maxLength: 80, optional: false }],
    ['a long text', z.string().max(2000), { kind: 'text', multiline: true }],
    ['a translation', translatedText(120), { kind: 'translated', multiline: false }],
    ['a choice', z.enum(['a', 'b']).default('b'), { kind: 'choice', options: ['a', 'b'], default: 'b', optional: true }],
    ['a choice written as a union', z.union([z.literal('a'), z.literal('b')]), { kind: 'choice', options: ['a', 'b'] }],
    ['several choices', z.array(z.enum(['a', 'b'])).min(1), { kind: 'choices', options: ['a', 'b'], min: 1 }],
    ['a switch', z.boolean().default(true), { kind: 'toggle', default: true }],
    ['a whole number', z.int().min(1).max(9), { kind: 'number', integer: true, min: 1, max: 9 }],
    ['a number with open ends', z.int().gt(1).lt(9), { kind: 'number', min: 2, max: 8 }],
    ['a product', stored('P'), { kind: 'reference', to: 'P' }],
    ['a photo that may be empty', stored('M').nullable(), { kind: 'reference', to: 'M', nullable: true }],
    ['a color', z.string().regex(/^#[0-9a-f]{6}$/i), { kind: 'color' }],
    ['a list', z.array(stored('C')).max(4), { kind: 'list', min: 0, max: 4 }],
    ['anything else', z.union([z.string(), z.number()]), { kind: 'unknown' }],
  ])('knows %s', (_name, schema, expected) => {
    expect(fieldOf(schema)).toMatchObject(expected)
  })

  it('knows shapes that a property tells apart, and names their fields by it', () => {
    const field = fieldOf(z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('photo'), media: stored('M') }),
      z.strictObject({ kind: z.literal('words'), text: z.string().max(10) }),
    ]))
    expect(field).toMatchObject({ kind: 'variant', property: 'kind', cases: [{ value: 'photo' }, { value: 'words' }] })
    expect(allFields(field).map(({ path }) => path)).toEqual(['it.photo.media', 'it.words.text'])
  })

  it('follows shared definitions, also into themselves', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: { node: { $ref: '#/$defs/node' }, sum: { allOf: [{ type: 'object', properties: { a: { type: 'boolean' } } }, { type: 'object', properties: { b: { type: 'boolean' } } }] } },
      $defs: { node: { $ref: '#/$defs/node' } },
    }
    const [node, sum] = readForm(schema).fields
    expect(node!.kind).toBe('unknown')
    expect(sum).toMatchObject({ kind: 'group', fields: [{ key: 'a' }, { key: 'b' }] })
  })

  it('makes a name of a key', () => expect(humanize('productCount')).toBe('Product count'))
})

describe('the forms of this release', () => {
  const style = readForm(themeJsonSchema('style') as JsonSchema)
  const variants = readForm(themeJsonSchema('variants') as JsonSchema)
  const pageSections = readSections(themeJsonSchema('sections') as JsonSchema)
  const forms: [string, Field][] = [
    ['style', style], ['variants', variants],
    ...pageSections.map(({ type, settings }): [string, Field] => [type, settings]),
    ...drivers.map((driver): [string, Field] => [driver.id, readForm(z.toJSONSchema(driver.settings, { io: 'input' }) as JsonSchema)]),
  ]

  it('has a form for every section', () => expect(pageSections.map(({ type }) => type)).toEqual(sections.map(({ type }) => type)))
  it.each(forms)('understands every field of %s', (_name, form) => {
    expect(allFields(form).filter(({ kind }) => kind === 'unknown')).toEqual([])
  })
  it('opens the default theme without a fault, and changes nothing by looking at it', () => {
    const theme = themeSchema.parse({})
    for (const [form, part] of [[style, theme.style], [variants, theme.variants]] as const) {
      const { input, faults } = submitForm(form, part)
      expect(faults).toEqual([])
      expect(input).toEqual(part)
    }
  })
  it.each(sections.map(section => [section.type, section] as const))('starts %s with values the server takes, or says what is missing', (type, section) => {
    const { settings } = pageSections.find(item => item.type === type)!
    const { input, faults } = submitForm(settings, startValue(settings))
    if (!faults.length) expect(section.settings.safeParse(input).error).toBeUndefined()
  })
})

it.each(sections.map(section => [section.type, section] as const))('shows a filled %s without a fault, and saves it as it was', (type, section) => {
  const { settings } = readSections(themeJsonSchema('sections') as JsonSchema).find(item => item.type === type)!
  const stored = section.settings.parse(section.sample)
  expect(submitForm(settings, stored)).toEqual({ input: stored, faults: [] })
})

describe('schemas written in other ways', () => {
  const read = (it: JsonSchema) => readForm({ type: 'object', properties: { it } }).fields[0]!

  it('may be empty through a list of types, or null among the values', () => {
    expect(read({ type: ['string', 'null'], maxLength: 20 })).toMatchObject({ kind: 'text', nullable: true, maxLength: 20 })
    expect(read({ type: ['integer', 'null'], minimum: 1 })).toMatchObject({ kind: 'number', integer: true, nullable: true, min: 1 })
    expect(read({ enum: ['a', 'b', null] })).toMatchObject({ kind: 'choice', options: ['a', 'b'], nullable: true })
    expect(read({ type: ['string', 'integer'] }).kind).toBe('unknown')
  })

  it('start a number without limits at zero, and one with limits inside them', () => {
    expect(fieldOf(z.int())).toMatchObject({ kind: 'number', min: undefined, max: undefined })
    expect([z.int(), z.int().min(3), z.int().max(-2)].map(schema => startValue(fieldOf(schema)))).toEqual([0, 3, -2])
  })

  it('cannot be emptied when that would bring the default back', () => {
    const field = fieldOf(z.string().max(40).nullable().default('color'))
    expect(field.nullable).toBe(false)
    expect(findFaults(field, null)).toEqual([])
    expect(fieldOf(z.string().nullable().default(null)).nullable).toBe(true)
  })

  it('may hold lists in lists', () => {
    const schema = z.strictObject({ groups: z.array(z.strictObject({ name: z.string().min(1), links: z.array(z.strictObject({ to: z.string().min(1) })).max(2) })).max(3) })
    const form = readForm(z.toJSONSchema(schema, { io: 'input' }) as JsonSchema)
    expect(allFields(form).map(({ path, kind }) => `${path} ${kind}`)).toEqual(['groups list', 'groups.name text', 'groups.links list', 'groups.links.to text'])
    const value = { groups: [{ name: 'a', links: [{ to: 'x' }, { to: '' }] }] }
    expect(findFaults(form, value)).toEqual([{ path: 'groups.0.links.1.to', fault: 'required' }])
    const { input } = submitForm(form, { groups: [{ name: 'a', links: [{ to: 'x' }] }] })
    expect(schema.parse(input)).toEqual(input)
  })
})

describe('values', () => {
  const form = formOf({
    title: translatedText(5), note: z.string().max(5).optional(), link: z.string().regex(/^\//).optional(),
    image: stored('M').nullable().default(null), count: z.int().min(1).max(3).default(2),
    rows: z.array(z.strictObject({ name: z.string().min(2).max(9) })).max(2).default([]),
  })

  it('start with the defaults, and without what may be left out', () => {
    expect(startValue(form)).toEqual({ title: {}, image: null, count: 2, rows: [] })
  })

  it('leave out what is empty and keep what is not understood', () => {
    expect(toInput(form, { title: { fa: 'آ', en: '' }, note: '', link: '', image: '', count: 2, rows: [], newer: { a: 1 } }))
      .toEqual({ title: { fa: 'آ' }, image: null, count: 2, rows: [], newer: { a: 1 } })
  })

  it('tell which field is wrong, and why', () => {
    const faults = findFaults(form, { title: { fa: 'خیلی بلند' }, link: 'x', count: 2.5, rows: [{ name: 'ok' }, { name: 'x' }] })
    expect(faults).toEqual([
      { path: 'title.fa', fault: 'too_long', limit: 5 }, { path: 'link', fault: 'bad_format' },
      { path: 'count', fault: 'not_whole' }, { path: 'rows.1.name', fault: 'too_short', limit: 2 },
    ])
    expect(faultProblems(faults, 'settings')['settings.rows.1.name']).toEqual({ key: 'errors.fault.too_short', values: { limit: 2 } })
    expect(findFaults(form, { title: {}, count: 9, rows: [1, 2, 3] })).toMatchObject([{ fault: 'too_big', limit: 3 }, { fault: 'too_many', limit: 2 }])
  })

  it('are sent as the smallest patch, with null for what was removed', () => {
    expect(changePatch({ a: 1, b: { c: 1, d: 2 }, e: [1] }, { a: 1, b: { c: 1 }, e: [1, 2] })).toEqual({ b: { d: null }, e: [1, 2] })
    expect(changePatch({ a: { b: 1 } }, { a: { b: 1 } })).toBeUndefined()
  })

  it('keep what both people wrote after a conflict, and name what both changed', () => {
    const [original, mine, theirs] = [{ a: 1, b: { c: 1, d: 1 } }, { a: 2, b: { c: 2, d: 1 } }, { a: 1, b: { c: 3, d: 3 } }]
    expect(rebase(original, mine, theirs)).toEqual({ a: 2, b: { c: 2, d: 3 } })
    expect(clashes(original, mine, theirs)).toEqual(['b.c'])
    // The same change twice, such as after an answer got lost, is no collision.
    expect(clashes(original, mine, mine)).toEqual([])
  })

  it('merge the items of a list one by one where they can be told apart', () => {
    const lists = { items: (item: { id: string }) => item.id }
    const item = (id: string, text = '') => ({ id, text })
    const join = (mine: object[], theirs: object[], original = [item('a'), item('b'), item('c')]) =>
      [{ items: original }, { items: mine }, { items: theirs }] as const
    const both = join([item('a', 'mine'), item('new'), item('c')], [item('c'), item('a'), item('b'), item('theirs')])
    // I removed b and added one, they moved c up and added another.
    expect(rebase(...both, lists)).toEqual({ items: [item('c'), item('a', 'mine'), item('new'), item('theirs')] })
    expect(clashes(...both, lists)).toEqual([])
    const removed = join([item('a', 'mine'), item('b'), item('c')], [item('b', 'theirs'), item('c')])
    expect(rebase(...removed, lists)).toEqual({ items: [item('b', 'theirs'), item('c')] })
    expect(clashes(...removed, lists)).toEqual(['items.a'])
  })

  it('copy a wrongly typed number as it is, and not as an empty field', () => {
    expect(copy({ price: Number.NaN, gone: undefined })).toEqual({ price: Number.NaN })
  })

  it('move inside a list, and never out of it', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b'], 1, -5)).toEqual(['b', 'a'])
    expect(moveItem(['a', 'b'], 7, 0)).toEqual(['a', 'b'])
  })
})
