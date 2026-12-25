import { isAt } from '../../../shared/chosen-names'
import type { AnyOperation, AuditEntry } from '../define'

/**
 * What an operation changes, as one text that is equal only when it is the same things, from the same values, to the same
 * values. Only the exact places that the operation declares are left out: people choose names such as `stock` too.
 */
export function comparable({ volatile = [], newReferences = [] }: Pick<AnyOperation, 'volatile' | 'newReferences'>, entries: AuditEntry[]): string {
  return canonical(entries.map(({ target, before = null, after = null, newTarget }) => {
    const known = JSON.stringify(before)
    const clean = (value: unknown) => walk(JSON.parse(JSON.stringify(value)), (path, item) => {
      if (volatile.some(place => isAt(path, place))) return undefined
      const isNew = newReferences.some(place => isAt(path, place)) && !known.includes(JSON.stringify(item))
      return isNew ? 'new' : item
    })
    return { target: newTarget ?? target, before: clean(before), after: clean(after) }
  }))
}

/** The same text for the same value, whatever the order of its keys. */
export const canonical = (value: unknown): string => JSON.stringify(walk(JSON.parse(JSON.stringify(value ?? null)), (_path, item) => item))

/** A copy with sorted keys, where `change` may replace what is at a place, or leave it out with `undefined`. */
function walk(value: unknown, change: (path: string[], item: unknown) => unknown, path: string[] = []): unknown {
  if (Array.isArray(value)) return value.map((item, index) => walk(item, change, [...path, String(index)]))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).flatMap(([key, item]) => {
    const place = [...path, key]
    const next = change(place, item)
    return next === undefined ? [] : [[key, walk(next, change, place)]]
  }))
}
