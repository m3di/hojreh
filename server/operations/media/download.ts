import type { IncomingMessage, RequestOptions } from 'node:http'
import { request } from 'node:https'
import { isIP } from 'node:net'
import { isPublicAddress, publicLookup, resolveName } from '../../security/public-address'
import type { Resolve } from '../../security/public-address'
import { OperationError } from '../errors'

const MAX_REDIRECTS = 3
const TIME_LIMIT_MS = 120_000

export { isPublicAddress }

/** What tests replace: name lookup, the request itself and the check of addresses. */
export interface Network {
  resolve: Resolve
  request(url: URL, options: RequestOptions): ReturnType<typeof request>
  isAllowed(address: string): boolean
  timeLimitMs: number
}

const internet: Network = {
  resolve: resolveName,
  request: (url, options) => request(url, options),
  isAllowed: isPublicAddress,
  timeLimitMs: TIME_LIMIT_MS,
}

const refuse = (message: string, reason: string) => new OperationError('invalid_input', message, { reason })

/** One answer for "no such name" and "a private address", so that nobody can map the internal network with it. */
const notPublic = () => refuse('The address does not lead to a public server on the internet.', 'address_not_public')

/**
 * Opens an https address given by a person or an agent, who may be tricked into naming a service inside our
 * own network. The checks happen on the address that is really connected to: the connection uses the very
 * answer that was checked, so a name cannot change its meaning in between, and every redirect starts over.
 *
 * The caller must read or destroy the response. Its size is not limited here.
 */
export async function openPublicUrl(address: string, network: Partial<Network> = {}): Promise<IncomingMessage> {
  const net = { ...internet, ...network }
  const signal = AbortSignal.timeout(net.timeLimitMs)
  let url = checkUrl(address, net)
  for (let hop = 0; ; hop++) {
    const response = await open(url, signal, net)
    const status = response.statusCode ?? 0
    if (status === 200) {
      if (/^(?:identity)?$/i.test(response.headers['content-encoding'] ?? '')) return response
      response.destroy()
      throw refuse('The server sent the file compressed, which was not asked for.', 'download_failed')
    }
    response.destroy()
    const { location } = response.headers
    if (![301, 302, 303, 307, 308].includes(status) || !location) {
      throw refuse(`The server answered with status ${status} instead of the file.`, 'download_failed')
    }
    if (hop === MAX_REDIRECTS) throw refuse(`The address redirects more than ${MAX_REDIRECTS} times.`, 'download_failed')
    if (!URL.canParse(location, url)) throw refuse('The address redirects to something that is not an address.', 'download_failed')
    url = checkUrl(new URL(location, url).href, net)
  }
}

function checkUrl(address: string, net: Network): URL {
  if (!URL.canParse(address)) throw refuse('This is not a complete address. It must start with https://', 'bad_address')
  const url = new URL(address)
  if (url.protocol !== 'https:') throw refuse('Only https:// addresses can be imported.', 'bad_address')
  if (url.port) throw refuse('Addresses with a port number cannot be imported.', 'bad_address')
  if (/\p{C}/u.test(address)) throw refuse('The address has invisible characters.', 'bad_address')
  if (url.username || url.password) throw refuse('Addresses with a user name or password cannot be imported.', 'bad_address')
  // Node connects to a literal address without a lookup, so it has to be checked here.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !net.isAllowed(host)) throw notPublic()
  return url
}

function open(url: URL, signal: AbortSignal, net: Network): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    net.request(url, {
      // A connection of its own: a shared one could have been opened before the address was checked.
      agent: false,
      lookup: publicLookup(notPublic, net),
      signal,
      headers: { 'accept': 'image/*,video/*', 'accept-encoding': 'identity', 'user-agent': 'Hojreh' },
    })
      .on('response', resolve)
      .on('error', error => reject(downloadError(error)))
      .end()
  })
}

/** Turns a failure of the network, before or while reading, into something the caller can act on. */
export function downloadError(error: unknown): unknown {
  if (error instanceof OperationError || !(error instanceof Error)) return error
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return refuse('The download took too long.', 'download_failed')
  const { code } = error as NodeJS.ErrnoException
  return code ? refuse(`The download failed (${code}).`, 'download_failed') : error
}
