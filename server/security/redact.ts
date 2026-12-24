import type { z } from 'zod'
import { isChosenName } from '../../shared/chosen-names'
import { privateMark } from '../../shared/private-fields'
import type { PrivateMark } from '../../shared/private-fields'

export const REDACTED = '[redacted]'
export const PERSONAL = '[personal]'
export const PERSONAL_CHANGED = '[personal, changed]'

/**
 * What must not reach the audit log in one run of an operation. Secrets are found by their value, wherever they turn up.
 * Personal data is found only by the name of its field or by `personal()`, never by its value: otherwise whoever writes a
 * note could hide an amount or a reference from the log, and from the person who approves, by writing the same text in it.
 */
export interface PrivateValues {
  secrets: Set<string>
  /** Names of the fields that hold secrets. */
  secretNames: Set<string>
  /** Names of the fields that hold personal data, so that old values under them are found too. */
  personalNames: Set<string>
}

export function noPrivateValues(): PrivateValues {
  return { secrets: new Set(), secretNames: new Set(), personalNames: new Set() }
}

class Personal {
  constructor(readonly value: unknown) {}
  /** Comparing two reviews has to notice when it changes. */
  toJSON() { return this.value }
}

/**
 * Marks a customer's data in an audit entry whose field has another name than in the input, or that was read from the
 * database: `after: { recipient: personal(order.name) }`. The log then shows only whether it changed. A text that
 * is made of several values has to be marked as a whole.
 */
export const personal = (value: unknown) => value === null || value === undefined ? value : new Personal(value)

/** Names whose values never belong in a log, whatever the schema says. Only for our own names, not for ones that somebody chose. */
const SECRET_NAME = /pass(?:word|phrase|wd)|secret|token|api[-_]?key|private[-_]?key|credential|authorization|cookie/i

/** Every text and number inside a value. */
export function leaves(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : []
  if (typeof value === 'number') return [String(value)]
  if (typeof value !== 'object' || value === null || value instanceof Date) return []
  return Object.values(value).flatMap(leaves)
}

type Found = (mark: PrivateMark, value: unknown, path: string[], schema: z.core.$ZodType) => void

/** Calls `found` for every field marked with `secretField()` or `personalField()`, also for those that were not sent. */
function walkPrivate(schema: z.core.$ZodType, value: unknown, found: Found, path: string[] = []): void {
  const mark = privateMark(schema)
  if (mark) return found(mark, value, path, schema)
  const visit = (inner: z.core.$ZodType, item: unknown, key?: string) => walkPrivate(inner, item, found, key === undefined ? path : [...path, key])
  const { def } = (schema as z.core.$ZodTypes)._zod
  switch (def.type) {
    case 'object': {
      const entries = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
      for (const [key, field] of Object.entries(def.shape)) visit(field, entries[key], key)
      return
    }
    case 'array':
      if (Array.isArray(value) && value.length) value.forEach(item => visit(def.element, item))
      else visit(def.element, undefined)
      return
    case 'record':
      if (typeof value === 'object' && value !== null) Object.values(value).forEach(item => visit(def.valueType, item))
      return
    case 'union':
      def.options.forEach(option => visit(option, value))
      return
    case 'intersection':
      visit(def.left, value)
      visit(def.right, value)
      return
    case 'pipe':
      visit(def.in, value)
      visit(def.out, value)
      return
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'nonoptional':
    case 'readonly':
    case 'catch':
      visit(def.innerType, value)
  }
}

/** Every field name inside a schema. */
function namesIn(schema: z.core.$ZodType): string[] {
  const { def } = (schema as z.core.$ZodTypes)._zod
  switch (def.type) {
    case 'object': return Object.entries(def.shape).flatMap(([key, field]) => [key, ...namesIn(field)])
    case 'array': return namesIn(def.element)
    case 'record': return namesIn(def.valueType)
    case 'union': return def.options.flatMap(namesIn)
    case 'intersection': return [...namesIn(def.left), ...namesIn(def.right)]
    case 'pipe': return [...namesIn(def.in), ...namesIn(def.out)]
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'nonoptional':
    case 'readonly':
    case 'catch': return namesIn(def.innerType)
    default: return []
  }
}

/** Finds what is private in an input. Names count even when no value was sent: the operation may still log the old one. */
export function collectPrivate(schema: z.core.$ZodType, value: unknown, found: PrivateValues): void {
  walkPrivate(schema, value, (mark, item, path, field) => {
    if (mark === 'secret') leaves(item).forEach(leaf => found.secrets.add(leaf))
    const names = mark === 'secret' ? found.secretNames : found.personalNames
    for (const name of [...path.slice(-1), ...namesIn(field)]) names.add(name)
  })
}

/** The personal texts of an input, for a person who may read them. */
export function personalTexts(schema: z.core.$ZodType, value: unknown): { field: string, text: string }[] {
  const texts: { field: string, text: string }[] = []
  walkPrivate(schema, value, (mark, item, path) => {
    if (mark === 'personal') for (const text of leaves(item)) texts.push({ field: path.join('.'), text })
  })
  return texts
}

/**
 * A copy that is safe to keep. Secrets become `[redacted]`. Personal data becomes `[personal]`, or
 * `[personal, changed]` where `previous` had something else in the same place.
 */
export function redact(value: unknown, found: PrivateValues = noPrivateValues(), previous: unknown = value): unknown {
  const secrets = [...found.secrets]
  const isSecret = (text: string) => secrets.some(secret => text.includes(secret))
  const hidden = (item: unknown, old: unknown) =>
    JSON.stringify(item) === JSON.stringify(old) ? PERSONAL : PERSONAL_CHANGED

  const visit = (item: unknown, old: unknown, path: string[] = []): unknown => {
    if (item instanceof Personal) return hidden(item, old)
    if (typeof item === 'string' || typeof item === 'number') return isSecret(String(item)) ? REDACTED : item
    if (item instanceof Date) return item.toISOString()
    if (Array.isArray(item)) return item.map((inner, index) => visit(inner, Array.isArray(old) ? old[index] : undefined, [...path, String(index)]))
    if (typeof item === 'object' && item !== null) {
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => {
        const oldInner = typeof old === 'object' && old !== null ? (old as Record<string, unknown>)[key] : undefined
        const safeKey = isSecret(key) ? REDACTED : key
        if (inner === null || inner === undefined) return [safeKey, inner]
        const place = [...path, key]
        if (isChosenName(place)) return [safeKey, visit(inner, oldInner, place)]
        if (found.secretNames.has(key) || (SECRET_NAME.test(key) && typeof inner !== 'boolean')) return [safeKey, REDACTED]
        if (found.personalNames.has(key)) return [safeKey, hidden(inner, oldInner)]
        return [safeKey, visit(inner, oldInner, place)]
      }))
    }
    return item
  }
  return visit(value, previous)
}
