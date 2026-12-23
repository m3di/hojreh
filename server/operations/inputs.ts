import { z } from 'zod'

/** For documents changed with a JSON merge patch. */
export const patchInput = z.strictObject({
  patch: z.record(z.string(), z.unknown())
    .describe('JSON merge patch: send only what changes. Lists are replaced whole; null returns a key to its default'),
  expectedRevision: z.int().min(0).optional()
    .describe('The revision you read. The change is refused if someone saved in between'),
})

export const noInput = z.strictObject({})
