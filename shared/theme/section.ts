import { z } from 'zod'

/** Short and stable: a person can name `home/hero-1` to their agent. */
export const sectionId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use lowercase letters, digits and dashes')

/**
 * Declares a page section. Each lives in `app/sections/<type>/` with its component, and is listed in
 * one of the area files in `app/sections/areas/` (schema) and its `.components.ts` neighbour (component).
 */
export function defineSection<const Type extends string, Shape extends z.ZodRawShape>(definition: {
  type: Type
  /** One sentence for people and agents: what the section is for. */
  description: string
  settings: z.ZodObject<Shape>
  /** Settings that make a presentable section, used in galleries and tests. */
  sample: z.input<z.ZodObject<Shape>>
}) {
  const instance = z.strictObject({
    id: sectionId,
    type: z.literal(definition.type),
    hidden: z.boolean().default(false),
    settings: definition.settings.strict(),
  }).describe(definition.description)
  return { ...definition, instance }
}
