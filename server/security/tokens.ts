import { createHash, randomBytes, randomInt } from 'node:crypto'

/** Tokens are stored only as this hash, so a copy of the database holds none that work. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** 256 random bits. The prefix lets secret scanners and `report_friction` recognize a leaked token. */
export const newToken = (kind: string) => `hojreh_${kind}_${randomBytes(32).toString('base64url')}`

/** Without letters and digits that look alike, since people read references out. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A short random reference such as `A-7KQ2MD`, to name a thing to a person or an agent. Not a secret. */
export const newReference = (prefix: string) =>
  `${prefix}-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`
