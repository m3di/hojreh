/** Agents read every tool and answer in full, and pay for it with room in the conversation. So what says nothing is left out. */
type Schema = Record<string, unknown>

const isObject = (value: unknown): value is Schema => typeof value === 'object' && value !== null && !Array.isArray(value)
const isEmpty = (value: unknown) => typeof value === 'object' && value !== null && Object.keys(value).length === 0
const mapValues = (value: Schema, change: (inner: unknown, key: string) => unknown): Schema =>
  Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, change(inner, key)]))

/** Keywords that hold data and not schemas. */
const DATA = new Set(['default', 'const', 'enum', 'examples', 'required', 'description', 'pattern'])
/** Keywords whose keys are names chosen by us, such as a field called `default`. */
const NAMED = new Set(['properties', '$defs'])

/** The same JSON schema in fewer words. That unknown keys are refused is left out too: the error says so, with the right ones. */
export function compactSchema<Value>(schema: Value): Value {
  if (Array.isArray(schema)) return schema.map(compactSchema) as Value
  if (!isObject(schema)) return schema
  const short: Schema = {}
  for (const [key, value] of Object.entries(schema)) {
    if (value === undefined || key === '$schema' || (key === 'additionalProperties' && value === false)) continue
    if (key === 'default' && isEmpty(value)) continue
    // zod writes these for every whole number.
    if ((key === 'maximum' && value === Number.MAX_SAFE_INTEGER) || (key === 'minimum' && value === Number.MIN_SAFE_INTEGER)) continue
    if (NAMED.has(key) && isObject(value)) short[key] = mapValues(value, compactSchema)
    else short[key] = DATA.has(key) ? value : compactSchema(value)
  }
  if (isObject(short.propertyNames)) delete short.propertyNames.type
  return orNull(short) as Value
}

/** `{ anyOf: [{ type: "string" }, { type: "null" }] }` as `{ type: ["string", "null"] }`. */
function orNull(schema: Schema): Schema {
  const { anyOf, ...rest } = schema
  if (!Array.isArray(anyOf) || anyOf.length !== 2) return schema
  const [value, nothing] = anyOf as Schema[]
  if (nothing?.type !== 'null' || typeof value?.type !== 'string' || 'const' in value || Object.keys(value).some(key => key in rest)) return schema
  return { ...value, ...rest, type: [value.type, 'null'], ...Array.isArray(value.enum) && { enum: [...value.enum, null] } }
}

const WORTH_SHARING = 90

/** Writes a setting that several sections have once, under its own name: `{ "$ref": "#/$defs/tone" }`. */
export function shareParts(schema: Schema): Schema {
  const seen = new Map<string, { key: string, part: Schema, count: number }>()
  const split = (part: Schema) => {
    const { default: start, ...shared } = part
    return { shared, own: start === undefined ? {} : { default: start } }
  }
  const visit = (value: unknown, change: (key: string, part: Schema) => Schema): unknown => {
    if (Array.isArray(value)) return value.map(inner => visit(inner, change))
    if (!isObject(value)) return value
    return mapValues(value, (inner, name) => {
      if (name !== 'properties' || !isObject(inner)) return DATA.has(name) ? inner : visit(inner, change)
      return mapValues(inner, (part, key) => isObject(part) ? change(key, part) : part)
    })
  }
  const count = (key: string, part: Schema): Schema => {
    const { shared } = split(part)
    const text = JSON.stringify(shared)
    if (text.length >= WORTH_SHARING) seen.set(text, { key, part: shared, count: (seen.get(text)?.count ?? 0) + 1 })
    visit(part, count)
    return part
  }
  visit(schema, count)

  const names = new Map<string, string>()
  const $defs: Schema = {}
  const replace = (key: string, part: Schema): Schema => {
    const { shared, own } = split(part)
    const text = JSON.stringify(shared)
    const known = seen.get(text)
    if (!known || known.count < 2) return visit(part, replace) as Schema
    if (!names.has(text)) {
      let name = known.key
      for (let number = 2; name in $defs; number++) name = `${known.key}${number}`
      names.set(text, name)
      $defs[name] = visit(shared, replace)
    }
    return { $ref: `#/$defs/${names.get(text)}`, ...own }
  }
  const short = visit(schema, replace) as Schema
  return names.size ? { ...short, $defs } : short
}

/**
 * Photos and videos inside an answer, without what only a browser needs: the blurred placeholder, and the smaller
 * versions. `media.get` still lists every file.
 */
function lightMedia(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lightMedia)
  if (!isObject(value) || value instanceof Date) return value
  if (!('placeholder' in value) || !Array.isArray(value.files)) return mapValues(value, lightMedia)
  const { placeholder: _, files, ...media } = value
  return { ...media, url: (files as { url?: string }[]).at(-1)?.url ?? null }
}

/** An operation's answer as an agent gets it. The panel gets it whole. */
export function lightAnswer(operation: string, value: unknown): unknown {
  if (operation === 'theme.describe') return mapValues(value as Schema, schema => shareParts(compactSchema(schema as Schema)))
  if (operation === 'media.get') return { ...value as object, placeholder: undefined }
  return lightMedia(value)
}
