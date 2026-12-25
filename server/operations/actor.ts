import { ROLE_PERMISSIONS } from '../../shared/permissions'
import type { Permission, Role } from '../../shared/permissions'

/** Who is asking. Built from a verified session or token, never from input. */
export type Actor
  = | { type: 'staff', staffId: string, name: string, role: Role, /** Hash of the session's token. */ session?: string }
    | { type: 'mcp', connectionId: string, client: string, staffId: string, name: string, role: Role, scopes: ReadonlySet<Permission> }
    /** Someone on the storefront. May run only `public` operations. */
    | { type: 'visitor' }
    /** The server itself, for setup and jobs. Never use it on behalf of a request that failed to sign in. */
    | { type: 'system', reason: string }

export const VISITOR: Actor = { type: 'visitor' }

export function hasPermission(actor: Actor, permission: Permission | 'public'): boolean {
  if (permission === 'public' || actor.type === 'system') return true
  if (actor.type === 'visitor') return false
  if (!ROLE_PERMISSIONS[actor.role].has(permission)) return false
  return actor.type === 'staff' || actor.scopes.has(permission)
}

export function staffIdOf(actor: Actor): string | null {
  return 'staffId' in actor ? actor.staffId : null
}

export function actorLabel(actor: Actor): string {
  switch (actor.type) {
    case 'staff': return actor.name
    case 'mcp': return `${actor.name} via ${actor.client}`
    case 'visitor': return 'visitor'
    case 'system': return `system: ${actor.reason}`
  }
}
