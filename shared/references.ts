import { z } from 'zod'
import { normalizeDigits } from './digits'

/** Short stable names such as `P-142`, which people and agents use to say which thing they mean. */
export const REFERENCE_KINDS = { P: 'product', V: 'variant', C: 'category', M: 'media item', T: 'page', D: 'discount code' } as const

export type ReferencePrefix = keyof typeof REFERENCE_KINDS

export type Reference<Prefix extends ReferencePrefix = ReferencePrefix> = `${Prefix}-${number}`

export function toReference<Prefix extends ReferencePrefix>(prefix: Prefix, id: number): Reference<Prefix> {
  return `${prefix}-${id}`
}

/** The number in a reference, or null when the text is not one. Accepts any digits and letter case. */
export function parseReference(prefix: ReferencePrefix, text: string): number | null {
  const match = /^([a-z])-([1-9]\d{0,8})$/i.exec(normalizeDigits(text).trim())
  return match && match[1]!.toUpperCase() === prefix ? Number(match[2]) : null
}

/** Input field that takes a reference and gives the handler its number. */
export function referenceField(prefix: ReferencePrefix, description = `Reference of a ${REFERENCE_KINDS[prefix]}`) {
  return z.string().max(20).describe(`${description} (such as ${prefix}-12)`).transform((text, ctx) => {
    const id = parseReference(prefix, text)
    if (id !== null) return id
    ctx.addIssue({ code: 'custom', message: `Must be the reference of a ${REFERENCE_KINDS[prefix]}, such as ${prefix}-12` })
    return z.NEVER
  })
}

/**
 * A reference kept inside a stored document, such as a theme, as its exact text. That is how a used photo is
 * found, so nothing else is accepted.
 */
export function storedReference(prefix: ReferencePrefix, description: string) {
  return z.string().regex(new RegExp(`^${prefix}-[1-9]\\d{0,8}$`), `Use the reference of a ${REFERENCE_KINDS[prefix]}, such as ${prefix}-12`)
    .describe(`${description} (such as ${prefix}-12)`)
}
