import type { z } from 'zod'
import type { DriverDefinition, DriverKind } from './types'

export function defineDriver<const Kind extends DriverKind, Shape extends z.ZodRawShape>(
  definition: DriverDefinition<Kind, Shape>,
): DriverDefinition<Kind, Shape> {
  if (!/^[a-z][a-z0-9-]*$/.test(definition.id)) throw new Error(`Bad driver id: ${definition.id}`)
  return definition
}
