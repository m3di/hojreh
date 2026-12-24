/** Without letters and digits that look alike, so that it can be read out or typed from another screen. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'

/** A password for somebody else, in groups: about 99 bits, and easy to pass on. */
export function newPassword(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = bytes => crypto.getRandomValues(bytes)): string {
  const letters: string[] = []
  while (letters.length < 20) {
    // Bytes above the last full round would make some letters likelier than others.
    for (const byte of random(new Uint8Array(32))) {
      if (byte < 256 - 256 % LETTERS.length && letters.length < 20) letters.push(LETTERS[byte % LETTERS.length]!)
    }
  }
  return letters.join('').match(/.{5}/g)!.join('-')
}
