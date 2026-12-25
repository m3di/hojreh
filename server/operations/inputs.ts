import { z } from 'zod'

type JsonSchema = Record<string, unknown> & { properties?: Record<string, JsonSchema> }

/** What a merge patch may hold: like the document, but nothing is required. Lists are sent whole, so their items stay as they are. */
function patchOf({ required: _, ...schema }: JsonSchema): JsonSchema {
  if (!schema.properties) return schema
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([key, inner]) => [key, patchOf(inner)])) }
}

/**
 * For documents changed with a JSON merge patch. Give the document's schema, so that whoever calls it can see what there
 * is to change, or for a very large one a text that says where to look.
 */
export const patchInput = (document: z.ZodObject | string) => z.strictObject({
  patch: z.record(z.string(), z.unknown()).meta({
    description: 'JSON merge patch: send only what changes. Lists are replaced whole; null returns a key to its default'
      + (typeof document === 'string' ? `. ${document}` : ''),
    ...typeof document !== 'string' && { properties: fieldsOf(document), propertyNames: undefined, additionalProperties: false },
  }),
  expectedRevision: z.int().min(0).optional()
    .describe('The revision you read. The change is refused if someone saved in between'),
})

function fieldsOf(document: z.ZodObject) {
  const { schemaVersion: _, ...fields } = patchOf(z.toJSONSchema(document, { io: 'input', unrepresentable: 'any' }) as JsonSchema).properties!
  return fields
}

export const noInput = z.strictObject({})
