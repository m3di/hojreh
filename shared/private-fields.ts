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

export type PrivateMark = 'secret' | 'personal'

/** The field's own mark, also when it is wrapped in `.optional()` and the like. */
export function privateMark(schema: z.core.$ZodType): PrivateMark | null {
  const meta = z.globalRegistry.get(schema)
  if (meta?.secret === true) return 'secret'
  if (meta?.personal === true) return 'personal'
  const { def } = (schema as z.core.$ZodTypes)._zod
  switch (def.type) {
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault': return privateMark(def.innerType)
    default: return null
  }
}

export const isSecretField = (schema: z.core.$ZodType) => privateMark(schema) === 'secret'
