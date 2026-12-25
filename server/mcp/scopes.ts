import { PERMISSIONS, ROLE_PERMISSIONS } from '../../shared/permissions'
import type { Permission, Role } from '../../shared/permissions'
import { activeRegistry } from '../operations/registry'

/** Customers' personal data. Offered separately and never ticked in advance. */
const PRIVATE_SCOPES: ReadonlySet<Permission> = new Set<Permission>(['customers.read'])

export const isPrivateScope = (scope: Permission) => PRIVATE_SCOPES.has(scope)

/**
 * The permissions that an operation available to agents needs. Permissions without one, such as managing staff,
 * are never offered. `mcp.connect` is left out because every connection has it.
 */
export function offeredScopes(role?: Role): Permission[] {
  const used = new Set(activeRegistry().all().filter(({ risk }) => risk !== 'never').map(({ permission }) => permission))
  return PERMISSIONS.filter(scope =>
    scope !== 'mcp.connect' && used.has(scope) && (!role || ROLE_PERMISSIONS[role].has(scope)))
}

/** What a client should ask for when it has no opinion. */
export const defaultScopes = () => offeredScopes().filter(scope => !isPrivateScope(scope))

export const describeScopes = (role: Role) =>
  offeredScopes(role).map(scope => ({ scope, private: isPrivateScope(scope) }))
