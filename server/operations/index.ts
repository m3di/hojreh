import type { z } from 'zod'
import { alertsOperations } from './alerts'
import { auditOperations } from './audit'
import type { AnyOperation, Operation } from './define'
import { driverOperations } from './drivers'
import { catalogOperations } from './catalog'
import { mediaOperations } from './media'
import { mcpOperations } from './mcp'
import { contentOperations } from './content'
import { ordersOperations } from './orders'
import { paymentsOperations } from './payments'
import { activateRegistry, createRegistry } from './registry'
import { sellingOperations } from './selling'
import { settingsOperations } from './settings'
import { staffOperations } from './staff'
import { storefrontOperations } from './storefront'
import { systemOperations } from './system'
import { themeOperations } from './theme'

/** Every operation, listed by area. Add yours to its area's list. */
const all = [
  ...settingsOperations,
  ...themeOperations,
  ...contentOperations,
  ...staffOperations,
  ...driverOperations,
  ...auditOperations,
  ...storefrontOperations,
  ...catalogOperations,
  ...mediaOperations,
  ...mcpOperations,
  ...sellingOperations,
  ...ordersOperations,
  ...paymentsOperations,
  ...alertsOperations,
  ...systemOperations,
] as const

export const registry = activateRegistry(createRegistry(all as unknown as AnyOperation[]))

type Listed = typeof all[number]

export type OperationName = Listed['name']

type Named<Name extends OperationName> = Extract<Listed, { name: Name }>

export type OperationInput<Name extends OperationName>
  = Named<Name> extends Operation<string, infer Input, unknown> ? z.input<Input> : never

export type OperationOutput<Name extends OperationName> = Awaited<ReturnType<Named<Name>['run']>>
