import type { Problem } from '../utils/failure'
import type { Field, GroupField } from './fields'

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

export const isEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => isEqual(item, b[index]))
  if (!isObject(a) || !isObject(b)) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every(key => isEqual(a[key], b[key]))
}

/** A copy without Vue's proxies, which `structuredClone` refuses. NaN stays, unlike in JSON: it is a number typed wrongly. */
export function copy<Value>(value: Value): Value {
  if (Array.isArray(value)) return value.map(copy) as Value
  if (!isObject(value)) return value
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, copy(item)])) as Value
}

/** What a new thing starts with: its defaults, and an empty value where there is none. */
export function startValue(field: Field): unknown {
  if (field.kind === 'group') return { ...Object.fromEntries(field.fields.flatMap(item => entry(item))), ...isObject(field.default) ? copy(field.default) : {} }
  if (field.default !== undefined) return copy(field.default)
  if (field.nullable) return null
  switch (field.kind) {
    case 'fixed': return field.value
    case 'translated':
    case 'map': return {}
    case 'choice': return field.options[0]
    case 'choices':
    case 'list': return []
    case 'toggle': return false
    case 'number': return Math.min(Math.max(0, field.min ?? 0), field.max ?? Infinity)
    case 'variant': return startCase(field, field.cases[0]!.value)
    case 'text':
    case 'reference':
    case 'color': return ''
    default: return undefined
  }
}

/** A field that may be left out and has no default starts absent, so that saving does not invent a value. */
function entry(field: Field): [string, unknown][] {
  const empty = field.optional && field.default === undefined && !field.nullable && field.kind !== 'group'
  const value = empty ? undefined : startValue(field)
  return value === undefined ? [] : [[field.key, value]]
}

export function startCase(field: Extract<Field, { kind: 'variant' }>, value: string): Json {
  const chosen = field.cases.find(item => item.value === value) ?? field.cases[0]!
  return { [field.property]: chosen.value, ...Object.fromEntries(chosen.fields.flatMap(entry)) }
}

/**
 * The value as the server takes it: empty optional texts are left out, and so are empty translations. Everything the
 * form did not understand stays as it was.
 */
export function toInput(field: Field, value: unknown): unknown {
  if (value === undefined || (value === null && field.nullable)) return value
  switch (field.kind) {
    case 'group': {
      if (!isObject(value)) return value
      return withFields(value, field.fields)
    }
    case 'variant': {
      if (!isObject(value)) return value
      return withFields(value, field.cases.find(item => item.value === value[field.property])?.fields ?? [])
    }
    case 'list': return Array.isArray(value) ? value.map(item => toInput(field.item, item)) : value
    case 'translated':
    case 'map': return isObject(value) ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== '' && item !== undefined && item !== null)) : value
    case 'text':
    case 'reference':
    case 'color': {
      if (value !== '') return value
      if (field.nullable) return null
      return field.optional && (field.default === undefined || field.kind !== 'text') ? undefined : value
    }
    default: return value
  }
}

function withFields(value: Json, fields: Field[]): Json {
  const result = { ...value }
  for (const field of fields) {
    const next = toInput(field, value[field.key])
    if (next === undefined) Reflect.deleteProperty(result, field.key)
    else result[field.key] = next
  }
  return result
}

/**
 * Whether one of the settings that decide where a driver's secrets go is another one than before. The stored secrets then have to be
 * entered again, as the server demands too. An emptied field is the default address, which is another one as well.
 */
export function isMoved(form: GroupField, destinations: string[], before: unknown, after: unknown): boolean {
  const [old, now] = [before, after].map(value => toInput(form, value) as Record<string, unknown>)
  return destinations.some(key => !isEqual(old![key] ?? null, now![key] ?? null))
}

export type Fault = 'required' | 'too_long' | 'too_short' | 'too_small' | 'too_big' | 'too_few' | 'too_many' | 'bad_format' | 'not_whole'

export interface FieldFault { path: string, fault: Fault, limit?: number }

/** What the schema would refuse, found before sending. The server decides; this only answers sooner and beside the field. */
export function findFaults(field: Field, value: unknown, path = ''): FieldFault[] {
  const inside = (key: string | number) => path ? `${path}.${key}` : String(key)
  const fault = (name: Fault, limit?: number): FieldFault[] => [{ path, fault: name, ...limit === undefined ? {} : { limit } }]

  if (value === undefined) return field.optional || field.default !== undefined ? [] : fault('required')
  // With a default it can be stored as null, although the form does not empty it.
  if (value === null) return field.nullable || field.default !== undefined ? [] : fault('required')
  switch (field.kind) {
    case 'group': return field.fields.flatMap(item => findFaults(item, (value as Json)[item.key], inside(item.key)))
    case 'variant': {
      const chosen = field.cases.find(item => item.value === (value as Json)[field.property])
      return chosen ? chosen.fields.flatMap(item => findFaults(item, (value as Json)[item.key], inside(item.key))) : fault('required')
    }
    case 'list':
    case 'choices': {
      const list = value as unknown[]
      if (list.length < field.min) return fault('too_few', field.min)
      if (field.max !== undefined && list.length > field.max) return fault('too_many', field.max)
      return field.kind === 'list' ? list.flatMap((item, index) => findFaults(field.item, item, inside(index))) : []
    }
    case 'translated': {
      const { maxLength } = field
      return Object.entries(value as Record<string, string>).flatMap(([language, text]) =>
        maxLength !== undefined && (text ?? '').trim().length > maxLength ? [{ path: inside(language), fault: 'too_long' as const, limit: maxLength }] : [])
    }
    case 'map': return Object.entries(value as Json).flatMap(([key, item]) => findFaults(field.item, item, inside(key)))
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value)) return fault('required')
      if (field.integer && !Number.isInteger(value)) return fault('not_whole')
      if (field.min !== undefined && value < field.min) return fault('too_small', field.min)
      return field.max !== undefined && value > field.max ? fault('too_big', field.max) : []
    }
    case 'color':
    case 'reference': return value === '' ? fault('required') : []
    case 'text': {
      const text = String(value).trim()
      if (!text) return field.minLength > 0 || (field.pattern && !new RegExp(field.pattern).test('')) ? fault('required') : []
      if (text.length < field.minLength) return fault('too_short', field.minLength)
      if (field.maxLength !== undefined && text.length > field.maxLength) return fault('too_long', field.maxLength)
      return field.pattern && !new RegExp(field.pattern).test(text) ? fault('bad_format') : []
    }
    default: return []
  }
}

/** Faults as the texts that stand beside the fields. */
export const faultProblems = (faults: FieldFault[], prefix = ''): Record<string, Problem> => Object.fromEntries(faults.toReversed().map(({ path, fault, limit }) =>
  [prefix && path ? `${prefix}.${path}` : prefix || path, { key: `errors.fault.${fault}` as const, values: limit === undefined ? undefined : { limit } }]))

/** Checks and cleans a whole form. */
export function submitForm(form: GroupField, value: unknown): { input: Json, faults: FieldFault[] } {
  const input = toInput(form, copy(value)) as Json
  return { input, faults: findFaults(form, input) }
}

/**
 * The JSON merge patch (RFC 7396) that turns `before` into `after`, or undefined when they are equal. Sending only what
 * changed is what lets two people edit different parts of one thing.
 */
export function changePatch(before: unknown, after: unknown): Json | undefined {
  if (!isObject(before) || !isObject(after)) throw new TypeError('Only objects can be patched')
  const patch: Json = {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [old, next] = [before[key], after[key]]
    if (isEqual(old, next)) continue
    if (next === undefined) patch[key] = null
    else if (isObject(old) && isObject(next)) patch[key] = changePatch(old, next)
    // Merging into nothing would drop the nulls inside, so a whole new value is sent as it is.
    else patch[key] = next
  }
  return Object.keys(patch).length ? patch : undefined
}

export function moveItem<Item>(list: readonly Item[], from: number, to: number): Item[] {
  if (from === to || !(from in list)) return [...list]
  const rest = list.toSpliced(from, 1)
  return rest.toSpliced(Math.max(0, Math.min(to, rest.length)), 0, list[from]!)
}

/** Lists whose items can be told apart, by the path of the list without positions: `options.values`. */
export type KeyedLists = Record<string, (item: never) => string>

function keysOf(list: unknown, path: string, lists: KeyedLists): Map<string, unknown> | null {
  const keyOf = lists[path] as ((item: unknown) => string) | undefined
  if (!keyOf || !Array.isArray(list)) return null
  const items = new Map(list.map(item => [keyOf(item), item]))
  return items.size === list.length ? items : null
}

/** All keys of the first list in its order, with the others of the second one behind the neighbor they had there. */
function arrange(first: string[], second: string[]): string[] {
  const result = [...first]
  second.forEach((key, index) => {
    if (!result.includes(key)) result.splice(index === 0 ? 0 : result.indexOf(second[index - 1]!) + 1, 0, key)
  })
  return result
}

/**
 * What both people wanted: mine where I changed something, theirs everywhere else. Items of a list in `lists` are merged
 * one by one, and one is gone only if somebody removed it. Any other list is taken whole.
 */
export function rebase(original: unknown, mine: unknown, theirs: unknown, lists: KeyedLists = {}, path = ''): unknown {
  if (isEqual(mine, original)) return theirs
  if (isEqual(theirs, original)) return mine
  const [old, own, other] = [keysOf(original, path, lists), keysOf(mine, path, lists), keysOf(theirs, path, lists)]
  if (old && own && other) {
    const common = (list: Map<string, unknown>) => [...list.keys()].filter(key => old.has(key) && own.has(key) && other.has(key))
    const isMoved = !isEqual(common(own), common(old))
    const order = isMoved ? arrange([...own.keys()], [...other.keys()]) : arrange([...other.keys()], [...own.keys()])
    return order.flatMap((key) => {
      if (own.has(key) && other.has(key)) return [rebase(old.get(key), own.get(key), other.get(key), lists, path)]
      // On one side only: added there, or removed on the other.
      return old.has(key) ? [] : [own.has(key) ? own.get(key) : other.get(key)]
    })
  }
  if (!isObject(original) || !isObject(mine) || !isObject(theirs)) return mine
  const result: Json = {}
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const value = rebase(original[key], mine[key], theirs[key], lists, path ? `${path}.${key}` : key)
    if (value !== undefined) result[key] = value
  }
  return result
}

/** The places that both people changed, and differently, such as `title.fa` or `variants.V-2.price`. */
export function clashes(original: unknown, mine: unknown, theirs: unknown, lists: KeyedLists = {}, path = '', shown = path): string[] {
  if (isEqual(mine, theirs) || isEqual(mine, original) || isEqual(theirs, original)) return []
  const inside = (key: string, base: string) => base ? `${base}.${key}` : key
  const [old, own, other] = [keysOf(original, path, lists), keysOf(mine, path, lists), keysOf(theirs, path, lists)]
  if (old && own && other) {
    return [...new Set([...old.keys(), ...own.keys(), ...other.keys()])]
      .flatMap(key => clashes(old.get(key), own.get(key), other.get(key), lists, path, inside(key, shown)))
  }
  if (!isObject(original) || !isObject(mine) || !isObject(theirs)) return [shown]
  return [...new Set([...Object.keys(original), ...Object.keys(mine), ...Object.keys(theirs)])]
    .flatMap(key => clashes(original[key], mine[key], theirs[key], lists, inside(key, path), inside(key, shown)))
}

export interface Merged<Doc> { doc: Doc, clash: string[] }

export const merge = <Doc>(original: Doc, mine: Doc, theirs: Doc, lists?: KeyedLists): Merged<Doc> =>
  ({ doc: rebase(original, mine, theirs, lists) as Doc, clash: clashes(original, mine, theirs, lists) })
