/**
 * Turns a JSON schema into a description of a form. Sections, theme options and driver settings are declared once,
 * with zod on the server; the panel draws whatever this finds, so a new one needs no page of its own.
 *
 * A field is recognized by what its schema accepts and not by its name. Anything this does not understand becomes
 * `unknown`: it is shown as something to change through an agent, and its value is always kept.
 */
export interface JsonSchema {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  default?: unknown
  description?: string
  pattern?: string
  format?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  minItems?: number
  maxItems?: number
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
  propertyNames?: JsonSchema
  additionalProperties?: JsonSchema | boolean
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  allOf?: JsonSchema[]
  $ref?: string
  $defs?: Record<string, JsonSchema>
  /** Our own: the field beside this one that names a product, one of whose options this is. */
  optionOf?: string
  /** Our own, from `.meta({ money: true })`: an amount in rials, shown in the unit of the shop. */
  money?: boolean
}

export type ReferenceKind = 'P' | 'V' | 'C' | 'M'

interface Base {
  /** Name in its group, such as `heading`. Items of a list have the name of the list. */
  key: string
  /** Names from the top, without positions in lists: `slides.heading`. Texts are found by it. */
  path: string
  description?: string
  default?: unknown
  /** May be left out. Without a default it then stays absent. */
  optional: boolean
  nullable: boolean
}

export interface GroupField extends Base { kind: 'group', fields: Field[] }

export type Field = Base & (
  | { kind: 'text', multiline: boolean, minLength: number, maxLength?: number, pattern?: string, format?: string, link: boolean, optionOf?: string }
  | { kind: 'translated', multiline: boolean, maxLength?: number }
  | { kind: 'choice', options: string[] }
  | { kind: 'choices', options: string[], min: number, max?: number }
  | { kind: 'toggle' }
  | { kind: 'number', integer: boolean, min?: number, max?: number, money?: boolean }
  | { kind: 'color' }
  | { kind: 'reference', to: ReferenceKind }
  | { kind: 'list', item: Field, min: number, max?: number }
  | { kind: 'group', fields: Field[] }
  /** One of several shapes, told apart by the value of `property`. */
  | { kind: 'variant', property: string, cases: { value: string, fields: Field[] }[] }
  /** A value for some of a fixed set of names, such as colors for single roles. */
  | { kind: 'map', keys: string[], item: Field }
  | { kind: 'fixed', value: unknown }
  | { kind: 'unknown' }
)

/** Texts that may be longer than this get a large box. */
const ONE_LINE = 200

/** Whose names of languages these are is not this file's business: every object keyed by languages is a translation. */
const LANGUAGE = /^[a-z]{2}$/

function accepts(pattern: string | undefined, yes: string[], no: string[]): boolean {
  if (!pattern) return false
  try {
    const test = new RegExp(pattern)
    return yes.every(text => test.test(text)) && !no.some(text => test.test(text))
  }
  catch {
    return false
  }
}

const REFERENCES: ReferenceKind[] = ['P', 'V', 'C', 'M']

/** `P-12` and nothing like `Q-12`: a rule for references, however it is written. */
function referenceKind(pattern?: string): ReferenceKind | undefined {
  return REFERENCES.find(kind => accepts(pattern, [`${kind}-1`, `${kind}-12`], ['', '12', ...REFERENCES.filter(other => other !== kind).map(other => `${other}-12`)]))
}

const isColor = (pattern?: string) => accepts(pattern, ['#1a6b5c', '#ffffff'], ['', 'red', '1a6b5c', '#zzzzzz'])

/** Leads somewhere: takes references as well as paths and web addresses, so it needs more help than a plain text. */
const isLink = (pattern?: string) => accepts(pattern, ['C-3', 'P-12', '/products', 'https://example.com/a'], ['', 'C3', 'products'])

const isNull = (schema: JsonSchema) => schema.type === 'null' || schema.const === null

const strings = (values: unknown[] | undefined): string[] | null =>
  values?.length && values.every(value => typeof value === 'string') ? values as string[] : null

/** Follows references and joins `allOf`, so that the rest sees one plain schema. */
function resolve(schema: JsonSchema, root: JsonSchema, depth = 0): JsonSchema {
  if (depth > 20) return {}
  if (schema.$ref) {
    const { $ref, ...rest } = schema
    const target = $ref.startsWith('#/')
      ? $ref.slice(2).split('/').reduce<unknown>((value, step) => (value as Record<string, unknown> | undefined)?.[step], root)
      : root
    return resolve({ ...target as JsonSchema, ...rest }, root, depth + 1)
  }
  if (schema.allOf) {
    const { allOf, ...rest } = schema
    const parts = allOf.map(part => resolve(part, root, depth + 1))
    return {
      ...Object.assign({}, ...parts) as JsonSchema,
      ...rest,
      properties: parts.some(part => part.properties) || rest.properties
        ? Object.assign({}, ...parts.map(part => part.properties), rest.properties) as Record<string, JsonSchema>
        : undefined,
      required: [...parts.flatMap(part => part.required ?? []), ...rest.required ?? []],
    }
  }
  return schema
}

function readString(schema: JsonSchema): Partial<Field> {
  const { pattern, format, minLength = 0, maxLength, optionOf } = schema
  const to = referenceKind(pattern)
  if (to) return { kind: 'reference', to }
  if (isColor(pattern)) return { kind: 'color' }
  return { kind: 'text', multiline: (maxLength ?? 0) > ONE_LINE && !pattern && !format, minLength, maxLength, pattern, format, link: isLink(pattern), optionOf }
}

function readVariants(cases: JsonSchema[], root: JsonSchema, path: string): Partial<Field> {
  const shapes = cases.map(item => resolve(item, root))
  const [first] = shapes
  const property = Object.keys(first?.properties ?? {}).find(name => shapes.every(shape => typeof shape.properties?.[name]?.const === 'string'))
  if (!property) return { kind: 'unknown' }
  return {
    kind: 'variant',
    property,
    cases: shapes.map((shape) => {
      const { [property]: tag, ...properties } = shape.properties!
      const value = tag!.const as string
      return { value, fields: readProperties({ ...shape, properties }, root, path ? `${path}.${value}` : value) }
    }),
  }
}

function readProperties(schema: JsonSchema, root: JsonSchema, path: string): Field[] {
  return Object.entries(schema.properties ?? {}).map(([key, value]) =>
    readField(value, { key, path: path ? `${path}.${key}` : key, optional: !schema.required?.includes(key) }, root))
}

function readShape(schema: JsonSchema, root: JsonSchema, base: { key: string, path: string }): Partial<Field> {
  if (schema.const !== undefined) return { kind: 'fixed', value: schema.const }
  const options = strings(schema.enum)
  if (options) return { kind: 'choice', options }

  const union = schema.oneOf ?? schema.anyOf
  if (union) {
    const constants = strings(union.map(item => resolve(item, root).const))
    return constants ? { kind: 'choice', options: constants } : readVariants(union, root, base.path)
  }
  switch (schema.type) {
    case 'string': return readString(schema)
    case 'boolean': return { kind: 'toggle' }
    case 'integer':
    case 'number': {
      const integer = schema.type === 'integer'
      // The largest numbers there are stand for "no limit".
      const limit = (value?: number) => value === undefined || Math.abs(value) >= Number.MAX_SAFE_INTEGER ? undefined : value
      return {
        kind: 'number', integer,
        min: limit(schema.minimum) ?? (schema.exclusiveMinimum !== undefined && integer ? schema.exclusiveMinimum + 1 : schema.exclusiveMinimum),
        max: limit(schema.maximum) ?? (schema.exclusiveMaximum !== undefined && integer ? schema.exclusiveMaximum - 1 : schema.exclusiveMaximum),
        ...schema.money && { money: true },
      }
    }
    case 'array': {
      if (!schema.items) return { kind: 'unknown' }
      const { minItems: min = 0, maxItems: max } = schema
      const item = readField(schema.items, { ...base, optional: false }, root)
      return item.kind === 'choice' ? { kind: 'choices', options: item.options, min, max } : { kind: 'list', item, min, max }
    }
    case 'object': {
      if (schema.properties) return { kind: 'group', fields: readProperties(schema, root, base.path) }
      const keys = strings(schema.propertyNames && resolve(schema.propertyNames, root).enum)
      if (!keys || typeof schema.additionalProperties !== 'object') return { kind: 'unknown' }
      const item = readField(schema.additionalProperties, { ...base, optional: false }, root)
      return keys.every(key => LANGUAGE.test(key)) && item.kind === 'text'
        ? { kind: 'translated', multiline: item.multiline, maxLength: item.maxLength }
        : { kind: 'map', keys, item }
    }
    default: return { kind: 'unknown' }
  }
}

function readField(source: JsonSchema, base: Pick<Base, 'key' | 'path' | 'optional'>, root: JsonSchema): Field {
  let schema = resolve(source, root)
  let nullable = false
  // `.nullable()` is written as a choice between the thing itself and null.
  const union = schema.anyOf ?? schema.oneOf
  if (union?.some(item => isNull(resolve(item, root)))) {
    const others = union.filter(item => !isNull(resolve(item, root)))
    const { anyOf: _any, oneOf: _one, ...rest } = schema
    nullable = true
    schema = others.length === 1 ? { ...resolve(others[0]!, root), ...rest } : { ...rest, anyOf: others }
  }
  // The same can be written as a list of types, or as null among the values.
  if (Array.isArray(schema.type) || schema.enum?.includes(null)) {
    const types = [schema.type ?? []].flat()
    const rest = types.filter(type => type !== 'null')
    nullable ||= rest.length < types.length || !!schema.enum?.includes(null)
    schema = { ...schema, type: rest.length === 1 ? rest[0] : undefined, enum: schema.enum?.filter(value => value !== null) }
  }
  // Changes are sent as a merge patch, where null means "back to the default", so such a field cannot be emptied.
  if (schema.default !== undefined && schema.default !== null) nullable = false
  return { ...base, description: schema.description, default: schema.default, nullable, ...readShape(schema, root, base) } as Field
}

/** The fields of an object schema, in the order they were declared. */
export function readForm(schema: JsonSchema): GroupField {
  const field = readField(schema, { key: '', path: '', optional: false }, schema)
  return field.kind === 'group' ? field : { ...field, kind: 'group', fields: [] }
}

/** A part of a form, for a page of its own. The rest of the value stays as it is. */
export const onlyFields = (form: GroupField, wanted: (key: string) => boolean): GroupField => ({ ...form, fields: form.fields.filter(({ key }) => wanted(key)) })

export interface SectionForm { type: string, description?: string, settings: GroupField }

/** The sections a page can hold, from the schema of one section. */
export function readSections(schema: JsonSchema): SectionForm[] {
  const root = resolve(schema, schema)
  return (root.oneOf ?? root.anyOf ?? [root]).map(item => resolve(item, schema)).flatMap((item) => {
    const type = item.properties?.type?.const
    const settings = item.properties?.settings
    if (typeof type !== 'string' || !settings) return []
    const form = readField(settings, { key: '', path: '', optional: false }, schema)
    return form.kind === 'group' ? [{ type, description: item.description, settings: form }] : []
  })
}

/** Every field, also those inside groups, lists and variants. For checking that each has a text. */
export function allFields(field: Field): Field[] {
  switch (field.kind) {
    case 'group': return field.fields.flatMap(item => [item, ...allFields(item)])
    case 'variant': return field.cases.flatMap(item => item.fields.flatMap(inner => [inner, ...allFields(inner)]))
    case 'list': return allFields(field.item)
    default: return []
  }
}

/** Which kind of media a field is most likely for. The picker starts there and still offers everything. */
export function mediaKindFor(key: string): 'image' | 'video' | undefined {
  if (/video|clip/i.test(key)) return 'video'
  return /image|photo|picture|poster|logo|icon|background/i.test(key) ? 'image' : undefined
}

/** `productCount` as `Product count`: what a field is called until somebody writes its text. */
export function humanize(name: string): string {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Options of the theme that lead somewhere have a page of their own, apart from the layout. */
export const isLinkField = (key: string) => /(?:Links|Columns|Seals)$/.test(key)
