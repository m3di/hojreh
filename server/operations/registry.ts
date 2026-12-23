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
    byName.set(operation.name, operation)
  }
  return {
    get: name => byName.get(name),
    all: () => [...byName.values()],
    forMcp: actor => [...byName.values()].filter(({ risk, permission }) =>
      risk !== 'never' && permission !== 'public' && hasPermission(actor, permission)),
  }
}
