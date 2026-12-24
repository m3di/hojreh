/**
 * Whether an address leads where it seems to: `https://shop.example@evil.example` leads to the second name, and characters
 * that show nothing or turn the direction can make any address look like another. Only for addresses: in Persian text the
 * zero-width non-joiner is an ordinary character.
 */
export const isPlainAddress = (address: string) => !/\p{C}/u.test(address) && !/^[a-z][a-z\d+.-]*:[/\\]*[^/\\?#]*@/i.test(address)

export const PLAIN_ADDRESS = 'An address cannot have a user name before its host, or invisible characters'
