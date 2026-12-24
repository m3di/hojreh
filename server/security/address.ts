import { BlockList, isIP } from 'node:net'

const inside = new BlockList()
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16]] as const) inside.addSubnet(net, bits)
for (const [net, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) inside.addSubnet(net, bits, 'ipv6')

/**
 * The part of an internet address that stands for one connection: all of IPv4, and the first half of IPv6, whose rest
 * a visitor can change at will. Null for an address inside a network: that is a proxy the server was not told about, and
 * counting by it would count all visitors as one.
 */
export function connectionOf(address: string): string | null {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '')
  const kind = isIP(plain)
  if (!kind || inside.check(plain, kind === 6 ? 'ipv6' : 'ipv4')) return null
  if (kind === 4) return plain
  const [head = '', tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split('::')
  const start = head ? head.split(':') : []
  const end = tail ? tail.split(':') : []
  const groups = tail === undefined ? start : [...start, ...Array<string>(8 - start.length - end.length).fill('0'), ...end]
  return `${groups.slice(0, 4).join(':')}::/64`
}
