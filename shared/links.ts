/**
 * Whether an address leads where it seems to: `https://shop.example@evil.example` leads to the second name, and characters
 * that show nothing or turn the direction can make any address look like another. Only for addresses: in Persian text the
 * zero-width non-joiner is an ordinary character. An outside address must also be a whole one: `https://[` is not.
 */
export const isPlainAddress = (address: string) => !/\p{C}/u.test(address) && !/^[a-z][a-z\d+.-]*:[/\\]*[^/\\?#]*@/i.test(address)
  && (!/^[a-z][a-z\d+.-]*:/i.test(address) || URL.canParse(address))

export const PLAIN_ADDRESS = 'An address must be complete, without a user name before its host and without invisible characters'
