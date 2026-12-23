import type { z } from 'zod'
import { privateMark } from '../../shared/private-fields'

export const REDACTED = '[redacted]'
export const PERSONAL = '[personal]'
export const PERSONAL_CHANGED = '[personal, changed]'

/** What must not reach the audit log in one run of an operation. */
export interface PrivateValues {
  secrets: Set<string>
  /** Texts and numbers that belong to a customer. */
  personal: Set<string>
  /** Names of fields that hold personal data, so that old values under them are found too. */
  personalNames: Set<string>
}

export function noPrivateValues(): PrivateValues {
  return { secrets: new Set(), personal: new Set(), personalNames: new Set() }
}

/** Names whose values never belong in a log, whatever the schema says. */
const SECRET_NAME = /pass(?:word|phrase|wd)|secret|token|api[-_]?key|private[-_]?key|credential|authorization|cookie/i

/** Shorter personal texts are removed only where they are the whole value, not inside other text. */
const SHORTEST_PART = 4

/** Every text and number inside a value. */
export function leaves(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : []
  if (typeof value === 'number') return [String(value)]
  if (typeof value !== 'object' || value === null || value instanceof Date) return []
  return Object.values(value).flatMap(leaves)
}

/** Finds the fields marked with `secretField()` and `personalField()`, wherever they are in the input. */
export function collectPrivate(schema: z.core.$ZodType, value: unknown, found: PrivateValues, name?: string): void {
  const mark = privateMark(schema)
  // The name counts even when no value was sent: the operation may still log the old one.
  if (mark === 'personal' && name) found.personalNames.add(name)
  if (mark) {
    for (const leaf of leaves(value)) found[mark === 'secret' ? 'secrets' : 'personal'].add(leaf)
    return
  }
  const visit = (inner: z.core.$ZodType, item: unknown, key = name) => collectPrivate(inner, item, found, key)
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

/**
 * A copy that is safe to keep. Secrets become `[redacted]`. Personal data becomes `[personal]`, or
 * `[personal, changed]` where `previous` had something else in the same place.
 */
export function redact(value: unknown, found: PrivateValues = noPrivateValues(), previous: unknown = value): unknown {
  const secrets = [...found.secrets]
  const parts = [...found.personal].filter(text => text.length >= SHORTEST_PART)
  const isSecret = (text: string) => secrets.some(secret => text.includes(secret))
  const isPersonal = (text: string) => found.personal.has(text) || parts.some(part => text.includes(part))
  const personal = (item: unknown, old: unknown) =>
    JSON.stringify(item) === JSON.stringify(old) ? PERSONAL : PERSONAL_CHANGED

  const visit = (item: unknown, old: unknown): unknown => {
    if (typeof item === 'string' || typeof item === 'number') {
      const text = String(item)
      if (isSecret(text)) return REDACTED
      return isPersonal(text) ? personal(item, old) : item
    }
    if (item instanceof Date) return item.toISOString()
    if (Array.isArray(item)) return item.map((inner, index) => visit(inner, Array.isArray(old) ? old[index] : undefined))
    if (typeof item === 'object' && item !== null) {
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => {
        const oldInner = typeof old === 'object' && old !== null ? (old as Record<string, unknown>)[key] : undefined
        const safeKey = isSecret(key) ? REDACTED : isPersonal(key) ? PERSONAL : key
        if (inner === null || inner === undefined) return [safeKey, inner]
        if (SECRET_NAME.test(key) && typeof inner !== 'boolean') return [safeKey, REDACTED]
        if (found.personalNames.has(key)) return [safeKey, personal(inner, oldInner)]
        return [safeKey, visit(inner, oldInner)]
      }))
    }
    return item
  }
  return visit(value, previous)
}
