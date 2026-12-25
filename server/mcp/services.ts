import { createOAuth } from '../auth/oauth'
import type { OAuth } from '../auth/oauth'
import { registry } from '../operations'
import { activateRegistry } from '../operations/registry'
import { getConfig, getDb, runOperation } from '../runtime'
import { createMcpEndpoint } from './endpoint'

let oauth: OAuth | undefined
let endpoint: ReturnType<typeof createMcpEndpoint> | undefined

export const getOAuth = () => oauth ??= createOAuth(getDb(), { url: getConfig().url })

export function getMcpEndpoint(version: string) {
  // Said here too: the build drops an import that is only there for its effect.
  if (!endpoint) activateRegistry(registry)
  return endpoint ??= createMcpEndpoint({ db: getDb(), run: runOperation, oauth: getOAuth(), url: getConfig().url, version })
}
