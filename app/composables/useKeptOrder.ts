const KEY = 'hojreh-checkout'
/** For a browser without storage. */
let own: string | undefined

/** `randomUUID` only exists with HTTPS, and shops are tried out without it. */
function makeKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = bytes[6]! & 0x0F | 0x40
  bytes[8] = bytes[8]! & 0x3F | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

function readKept(): { key: string, goods: string } | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { key?: unknown, goods?: unknown } | null
    return typeof kept?.key === 'string' && typeof kept.goods === 'string' ? { key: kept.key, goods: kept.goods } : null
  }
  catch {
    return null
  }
}

/**
 * Names the order that is about to be placed, so that sending it twice makes one. The browser keeps the name until the
 * shop has answered. When no answer came, the page finds the order by it later: by then the basket is empty, and whoever
 * sees that would order again. The name opens nothing without the basket's cookie. In the browser only.
 */
export function useKeptOrder() {
  return {
    /** The name for these goods. What is in the basket later is another order. */
    keyFor(goods: string): string {
      const kept = readKept()
      if (kept?.goods === goods) return kept.key
      const key = makeKey()
      try {
        localStorage.setItem(KEY, JSON.stringify({ key, goods }))
        return key
      }
      catch {
        return own ??= key
      }
    },
    forget() {
      own = undefined
      try {
        localStorage.removeItem(KEY)
      }
      catch { /* There is no storage. */ }
    },
    /** The order that was placed without an answer, or null. Throws when the shop cannot be reached. */
    async find(): Promise<{ number: string, key: string } | null> {
      const key = readKept()?.key ?? own
      if (!key) return null
      return (await $fetch<{ order: { number: string, key: string } | null }>('/api/storefront/checkout/find', { method: 'POST', body: { key } })).order
    },
  }
}
