/** Places where shops talk to their customers, in the order they are shown. Their names are texts: `shop.social.<id>`. */
interface Service {
  /** The hosts that belong to it. Links to anywhere else are refused. */
  hosts: string[]
  /** Makes an address from a name such as `@my-shop`. Without it only a whole address will do. */
  of?: (name: string) => string
}

export const SOCIAL = {
  instagram: { hosts: ['instagram.com'], of: name => `https://instagram.com/${name}` },
  telegram: { hosts: ['t.me', 'telegram.me'], of: name => `https://t.me/${name}` },
  whatsapp: { hosts: ['wa.me', 'whatsapp.com'] },
  eitaa: { hosts: ['eitaa.com'], of: name => `https://eitaa.com/${name}` },
  bale: { hosts: ['ble.ir'], of: name => `https://ble.ir/${name}` },
  rubika: { hosts: ['rubika.ir'], of: name => `https://rubika.ir/${name}` },
  aparat: { hosts: ['aparat.com'], of: name => `https://www.aparat.com/${name}` },
  youtube: { hosts: ['youtube.com', 'youtu.be'], of: name => `https://www.youtube.com/@${name}` },
  x: { hosts: ['x.com', 'twitter.com'], of: name => `https://x.com/${name}` },
  linkedin: { hosts: ['linkedin.com'] },
} as const satisfies Record<string, Service>

export type SocialId = keyof typeof SOCIAL
export const SOCIAL_IDS = Object.keys(SOCIAL) as SocialId[]

/**
 * The https address of a shop at one of these, or null. Takes what people paste: the address with or without https://,
 * or a name after an @. It has to lead to a page there, not only to the front page.
 */
export function socialAddress(id: SocialId, text: string): string | null {
  const { hosts, of }: Service = SOCIAL[id]
  const typed = text.trim()
  const name = /^@([\w.-]{2,60})$/.exec(typed)?.[1]
  if (name) return of?.(name) ?? null
  const address = /^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`
  if (/\s/.test(address) || !URL.canParse(address)) return null
  const url = new URL(address)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname === '/') return null
  return hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url.href : null
}

/** For paper and lists: the address without what every address has. */
export const shortAddress = (address: string) => address.replace(/^https:\/\/(?:www\.)?/, '').replace(/[?#].*$|\/$/g, '')

/** The links that are there, in their usual order. */
export const socialLinks = (social: Partial<Record<SocialId, string>>) =>
  SOCIAL_IDS.flatMap(id => social[id] ? [{ id, href: social[id] }] : [])
