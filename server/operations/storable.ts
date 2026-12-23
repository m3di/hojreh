import { OperationError } from './errors'

/**
 * Refuses text that PostgreSQL cannot store: a NUL character, or half of a surrogate pair, which is what is left
 * when an emoji is cut in two. Without this check it would fail deep inside an operation as a server error.
 */
export function requireStorableText(input: unknown, operation: string): void {
  const path = findBadText(input, [])
  if (!path) return
  throw new OperationError('invalid_input', `Invalid input for ${operation}`, {
    issues: [{ path: path.join('.'), code: 'custom', message: 'Contains a character that cannot be stored (NUL or half of an emoji)' }],
  })
}

const isBad = (text: string) => text.includes('\0') || !text.isWellFormed()

function findBadText(value: unknown, path: string[]): string[] | null {
  if (typeof value === 'string') return isBad(value) ? path : null
  // Only what JSON can hold: a stream or a file is not looked into.
  const plain = Array.isArray(value) || (typeof value === 'object' && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value)))
  if (!plain) return null
  for (const [key, inner] of Object.entries(value as object)) {
    if (isBad(key)) return path
    const found = findBadText(inner, [...path, key])
    if (found) return found
  }
  return null
}
