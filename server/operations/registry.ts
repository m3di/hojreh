import { hasPermission } from './actor'
import type { Actor } from './actor'
import type { AnyOperation } from './define'

export interface Registry {
  get(name: string): AnyOperation | undefined
  all(): AnyOperation[]
  /** What an MCP connection may see: no `never` operations and nothing beyond its scopes. */
  forMcp(actor: Actor): AnyOperation[]
}

export function createRegistry(operations: readonly AnyOperation[]): Registry {
  const byName = new Map<string, AnyOperation>()
  for (const operation of operations) {
    if (byName.has(operation.name)) throw new Error(`Two operations are named ${operation.name}`)
    if (operation.risk === 'approval' && !operation.review) throw new Error(`${operation.name} needs approval, so it must declare review()`)
    if (operation.risk === 'approval' && 'prepare' in operation && operation.prepare) {
      throw new Error(`${operation.name} needs approval, so it cannot have prepare(): that would run inside the approval's transaction`)
    }
    if (operation.needsApproval && (operation.risk !== 'direct' || operation.kind !== 'write' || operation.prepare)) {
      throw new Error(`${operation.name} declares needsApproval, so it must be a direct write without prepare()`)
    }
    if (operation.quiet && operation.permission !== 'public') throw new Error(`${operation.name} is for staff, so it cannot be quiet`)
    byName.set(operation.name, operation)
  }
  return {
    get: name => byName.get(name),
    all: () => [...byName.values()],
    forMcp: actor => [...byName.values()].filter(({ risk, permission }) =>
      risk !== 'never' && permission !== 'public' && hasPermission(actor, permission)),
  }
}

let active: Registry | undefined

/** Makes a registry the one that operations look others up in. A direct import would be circular. */
export function activateRegistry(registry: Registry): Registry {
  return active = registry
}

export function activeRegistry(): Registry {
  if (!active) throw new Error('No registry is active: import server/operations first')
  return active
}
