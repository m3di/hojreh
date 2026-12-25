import { lookup } from 'node:dns'
import type { LookupAddress } from 'node:dns'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

/** The document could not be reached, as opposed to being wrong. */
export class DocumentUnreachable extends Error {}

const MAX_BYTES = 64 * 1024
const TIMEOUT = 5000

/** Addresses inside the server's own networks. A client's address must not make the server call them. */
const internal = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) internal.addSubnet(network, prefix, 'ipv4')

/** Only global unicast IPv6, without the ranges that carry an IPv4 address inside (mapped, 6to4, Teredo, NAT64). */
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const embeddedV6 = new BlockList()
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  embeddedV6.addSubnet(network, prefix, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !internal.check(address, 'ipv4')
  return family === 6 && globalV6.check(address, 'ipv6') && !embeddedV6.check(address, 'ipv6')
}

/** An https address with a path, without anything that could make two spellings of it look different. */
export function isDocumentAddress(id: string): boolean {
  if (id.length > 1000 || !URL.canParse(id)) return false
  const url = new URL(id)
  return url.protocol === 'https:' && url.href === id && url.pathname !== '/' && !url.port
    && !url.username && !url.password && !url.hash && isIP(url.hostname.replace(/^\[|\]$/g, '')) === 0
}

/**
 * Fetches a client's metadata document. The address comes from a stranger, so: https only, no redirects, a
 * small answer, a short time, and only public addresses, checked on the very lookup the connection uses.
 */
export function fetchClientDocument(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const fail = (reason: string) => reject(new DocumentUnreachable(reason))
    const call = request(id, {
      headers: { 'accept': 'application/json', 'user-agent': 'hojreh' },
      signal: AbortSignal.timeout(TIMEOUT),
      agent: false,
      lookup: (hostname, options, callback) => lookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
        const allowed = error ? [] : addresses.filter(({ address }) => isPublicAddress(address))
        if (!allowed.length) return callback(error ?? new Error('not a public address'), '')
        if (options.all) return callback(null, allowed)
        callback(null, allowed[0]!.address, allowed[0]!.family)
      }),
    }, (response) => {
      if (response.statusCode !== 200) {
        response.destroy()
        return fail(`answered ${response.statusCode}`)
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BYTES) response.destroy(new Error('too large'))
        else chunks.push(chunk)
      })
      response.on('error', error => fail(error.message))
      response.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        }
        catch {
          fail('not JSON')
        }
      })
    })
    call.on('error', error => fail(error.message))
    call.end()
  })
}

/**
 * The documents of Claude and ChatGPT, as published on 2026-12-23 and 2026-12-25. Used only when the server cannot reach them, because some
 * servers have no open route abroad and a shop must not depend on a foreign service.
 */
export const KNOWN_DOCUMENTS: Record<string, unknown> = {
  'https://claude.ai/oauth/mcp-oauth-client-metadata': {
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    client_name: 'Claude',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    token_endpoint_auth_method: 'none',
  },
  'https://claude.ai/oauth/claude-code-client-metadata': {
    client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
    client_name: 'Claude Code',
    redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    token_endpoint_auth_method: 'none',
  },
  'https://chatgpt.com/oauth/client.json': {
    client_id: 'https://chatgpt.com/oauth/client.json',
    client_name: 'ChatGPT',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
  },
}
