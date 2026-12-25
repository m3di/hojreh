import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import type { LookupFunction } from 'node:net'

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

export type Resolve = (hostname: string) => Promise<{ address: string, family: number }[]>

export const resolveName: Resolve = hostname => lookup(hostname, { all: true })

/**
 * A name lookup for `request()` that refuses names which lead to a private address. The connection uses the very answer
 * that was checked, so a name cannot change its meaning in between. `refusal` makes the error, also for a name that does not exist.
 */
export function publicLookup(refusal: () => Error, options: { resolve?: Resolve, isAllowed?: (address: string) => boolean } = {}): LookupFunction {
  const { resolve = resolveName, isAllowed = isPublicAddress } = options
  return (hostname, { all }, callback) => {
    resolve(hostname).then((found) => {
      // One private answer among public ones is already a sign of an attack.
      if (!found.length || !found.every(({ address }) => isAllowed(address))) throw refusal()
      if (all) callback(null, found)
      else callback(null, found[0]!.address, found[0]!.family)
    }).catch(() => callback(refusal(), '', 0))
  }
}
