import { z } from 'zod'

/**
 * A text field that holds a secret. It is stored encrypted, never returned, and removed from audit rows.
 * Add checks through the arguments: refining the result would lose the mark.
 */
export function secretField(description: string, options: { min?: number, max?: number } = {}) {
  return z.string().min(options.min ?? 1).max(options.max ?? 4000).meta({ description, secret: true })
}

/**
 * Marks a customer's personal data: a phone number, an address, a name. Audit rows then show that the
 * field was set or changed, but not its value. Works on a single field or a whole object. Apply it last,
 * except for `.optional()`, `.nullable()` and `.default()`: anything else would lose the mark.
 */
export function personalField<Schema extends z.ZodType>(schema: Schema): Schema {
  return schema.meta({ ...schema.meta(), personal: true })
}

/**
 * Marks a setting that decides which server a driver's secrets are sent to, such as the address of an API. When it changes, the
 * stored secrets are refused until they are entered again: otherwise whoever may change the address could have them sent to
 * themselves. Apply it last, as with `personalField()`.
 */
export function secretsGoTo<Schema extends z.ZodType>(schema: Schema): Schema {
  return schema.meta({ ...schema.meta(), secretsGoTo: true })
}

export type PrivateMark = 'secret' | 'personal'

/** Whether the field has the mark itself, also when it is wrapped in `.optional()` and the like. */
function hasMark(schema: z.core.$ZodType, mark: string): boolean {
  if (z.globalRegistry.get(schema)?.[mark] === true) return true
  const { def } = (schema as z.core.$ZodTypes)._zod
  switch (def.type) {
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault': return hasMark(def.innerType, mark)
    default: return false
  }
}

export const privateMark = (schema: z.core.$ZodType): PrivateMark | null =>
  hasMark(schema, 'secret') ? 'secret' : hasMark(schema, 'personal') ? 'personal' : null

export const isSecretField = (schema: z.core.$ZodType) => privateMark(schema) === 'secret'
export const isSecretsDestination = (schema: z.core.$ZodType) => hasMark(schema, 'secretsGoTo')
