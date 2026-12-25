import { lookup } from 'node:dns/promises'
import type { IncomingMessage, RequestOptions } from 'node:http'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import { OperationError } from '../errors'

const MAX_REDIRECTS = 3
const TIME_LIMIT_MS = 120_000

/** IPv4 ranges that are not the public internet: private, loopback, link-local (cloud metadata), test, multicast. */
const closed4 = new BlockList()
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) closed4.addSubnet(network, bits, 'ipv4')

/** Public IPv6 is one block. The exceptions in it are tunnels, which can lead to a private IPv4 address, and examples. */
const open6 = new BlockList()
open6.addSubnet('2000::', 3, 'ipv6')
const closed6 = new BlockList()
for (const [network, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  closed6.addSubnet(network, bits, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4: return !closed4.check(address, 'ipv4')
    // Everything outside 2000::/3 is refused, which includes IPv4 written as IPv6 (::ffff:10.0.0.1).
    case 6: return open6.check(address, 'ipv6') && !closed6.check(address, 'ipv6')
    default: return false
  }
}

/** What tests replace: name lookup, the request itself and the check of addresses. */
export interface Network {
  resolve(hostname: string): Promise<{ address: string, family: number }[]>
  request(url: URL, options: RequestOptions): ReturnType<typeof request>
  isAllowed(address: string): boolean
  timeLimitMs: number
}

const internet: Network = {
  resolve: hostname => lookup(hostname, { all: true }),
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
  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    net.resolve(hostname).then((found) => {
      // One private answer among public ones is already a sign of an attack.
      if (!found.length || !found.every(({ address }) => net.isAllowed(address))) throw notPublic()
      if (options.all) callback(null, found)
      else callback(null, found[0]!.address, found[0]!.family)
    }).catch((error) => {
      callback(error instanceof OperationError ? error : notPublic(), '', 0)
    })
  }
  return new Promise((resolve, reject) => {
    net.request(url, {
      // A connection of its own: a shared one could have been opened before the address was checked.
      agent: false,
      lookup: checkedLookup,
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
