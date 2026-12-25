import { alertsPermissions } from './alerts'
import { catalogPermissions } from './catalog'
import { corePermissions } from './core'
import { mcpPermissions } from './mcp'
import { mediaPermissions } from './media'
import { ordersPermissions } from './orders'
import { paymentsPermissions } from './payments'
import { themePermissions } from './theme'

/**
 * What staff may do. A permission names an area and a verb; roles are sets of them, and an MCP
 * connection holds a subset of its staff member's role.
 */
const all = {
  ...corePermissions,
  ...themePermissions,
  ...catalogPermissions,
  ...mediaPermissions,
  ...mcpPermissions,
  ...ordersPermissions,
  ...paymentsPermissions,
  ...alertsPermissions,
}

export type Permission = keyof typeof all

export const PERMISSIONS = Object.keys(all) as Permission[]

export const ROLES = ['owner', 'manager', 'editor'] as const

export type Role = typeof ROLES[number]

const having = (role: 'manager' | 'editor') =>
  new Set(PERMISSIONS.filter(permission => (all[permission] as readonly string[]).includes(role)))

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(PERMISSIONS),
  manager: having('manager'),
  editor: having('editor'),
}
