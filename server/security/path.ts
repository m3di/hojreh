/**
 * The path of an address as the router reads it, for a rule that must not miss a page: without the query, in lower case,
 * decoded, and with one slash where there are several. `/en/ORDER/12` and `//en/order/12` show the same page.
 */
export function plainPath(address: string): string {
  const path = address.split(/[?#]/)[0]!
  let decoded = path
  try {
    decoded = decodeURIComponent(path)
  }
  catch {
    // A damaged address: compare it as it is.
  }
  return decoded.replace(/[/\\]+/g, '/').toLowerCase()
}

/** Pages for staff. */
export const isPanelAddress = (address: string) => /^\/panel(?:\/|$)/.test(plainPath(address))

/** Pages of one visitor: their basket, address and orders. */
export const isPrivatePage = (address: string) => /^\/[a-z]{2}\/(?:basket|checkout|order)(?:\/|$)/.test(plainPath(address))
