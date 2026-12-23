export interface Change {
  /** Where in the value, such as `variants.header.height`. Empty for the value itself. */
  path: string
  before: unknown
  after: unknown
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const KEYS = ['id', 'ref'] as const

/** Lists of things with their own `id` or `ref`, such as page sections and variants, are compared by it. */
function byKey(value: unknown): Map<string, Json> | null {
  if (!Array.isArray(value) || !value.every(isObject)) return null
  const key = KEYS.find(name => value.every(item => typeof item[name] === 'string'))
  if (!key) return null
  const items = new Map(value.map(item => [item[key] as string, item]))
  // Two with one name would hide one of them.
  return items.size === value.length ? items : null
}

/** What differs between two JSON values, down to the smallest parts, for showing to a person. */
export function listChanges(before: unknown, after: unknown, path = ''): Change[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  const inside = (key: string) => path ? `${path}.${key}` : key

  const [oldItems, newItems] = [byKey(before), byKey(after)]
  if (oldItems && newItems) {
    const ids = [...new Set([...oldItems.keys(), ...newItems.keys()])]
    const changes = ids.flatMap(id => listChanges(oldItems.get(id), newItems.get(id), inside(id)))
    // Removing one, or adding one at the end, says enough. Any other order is shown.
    const expected = [...[...oldItems.keys()].filter(id => newItems.has(id)), ...[...newItems.keys()].filter(id => !oldItems.has(id))]
    if (expected.join('\n') !== [...newItems.keys()].join('\n')) {
      changes.push({ path: inside('order'), before: [...oldItems.keys()], after: [...newItems.keys()] })
    }
    return changes
  }
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .flatMap(key => listChanges(before[key], after[key], inside(key)))
  }
  return [{ path, before: before ?? null, after: after ?? null }]
}

export const ROW_LIMIT = 60
export const VALUE_LIMIT = 600

/** Looks come last: a changed text or link matters more to whoever decides than forty changed colors. */
export function looksLast<T extends { path: string }>(changes: T[]): T[] {
  const rank = ({ path }: T) => /^(?:theme\.)?style(?:\.|$)/.test(path) ? 2 : /^(?:theme\.)?variants\.(?!V-)/.test(path) ? 1 : 0
  return changes.toSorted((a, b) => rank(a) - rank(b))
}

/** What a closed list shows, and how much it leaves out. An open list leaves out nothing. */
export function visiblePart<T extends { values: { text: string }[] }>(all: T[], open: boolean) {
  const rows = open ? all : all.slice(0, ROW_LIMIT)
  return {
    rows,
    moreRows: all.length - rows.length,
    longValues: open ? 0 : rows.flatMap(row => row.values).filter(({ text }) => text.length > VALUE_LIMIT).length,
  }
}
