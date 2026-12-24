import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { OperationError } from '../operations/errors'

/** OWASP's scrypt setting for 64 MB. The parameters are stored with each hash, so they can be raised. */
const COST = { N: 2 ** 16, r: 8, p: 2 }
const KEY_LENGTH = 32

/** Each hash takes 64 MB, so only a few run at once; the rest wait. */
const MAX_PARALLEL = 2
/** How many sign-ins may wait. With two at a time the last of them waits for a few seconds. */
const MAX_WAITING = 40
const MAX_WAITING_EACH = 3

/**
 * Whose password it is about. A sign-in comes from a network. `known`: somebody has signed in from there before, so it goes
 * ahead of the others and has places of its own. A person who is signed in already never waits behind sign-ins.
 */
export type Asker = { network: string, known: boolean } | { person: string }

interface Waiting { start: () => void, refuse: (error: Error) => void }

/**
 * Strangers can send wrong passwords without end, so places are shared out: a few for each network, or person, and they take
 * turns. When all places are taken, the network with the most waiting gives one up, or else one at random does, so that
 * whoever is new always has a chance.
 */
class Lane {
  readonly #askers = new Map<string, Waiting[]>()
  #count = 0

  join(asker: string, waiting: Waiting): void {
    const own = this.#askers.get(asker) ?? []
    if (own.length >= MAX_WAITING_EACH) throw tooBusy()
    if (this.#count >= MAX_WAITING) this.#dropOne()
    // Read again: the one dropped may have been the last of this one.
    this.#askers.set(asker, [...this.#askers.get(asker) ?? [], waiting])
    this.#count++
  }

  #dropOne() {
    const most = Math.max(...[...this.#askers.values()].map(list => list.length))
    const candidates = [...this.#askers.entries()].filter(([, list]) => list.length === most)
    const [asker, list] = candidates[Math.floor(Math.random() * candidates.length)]!
    list.pop()!.refuse(tooBusy())
    if (!list.length) this.#askers.delete(asker)
    this.#count--
  }

  next(): Waiting | undefined {
    const [first] = this.#askers
    if (!first) return undefined
    const [asker, [waiting, ...rest]] = first
    this.#askers.delete(asker)
    if (rest.length) this.#askers.set(asker, rest)
    this.#count--
    return waiting
  }
}

const tooBusy = () => new OperationError('rate_limited', 'Too many passwords are being checked. Try again in a moment', { reason: 'busy', retryAfterSeconds: 3 })

let running = 0
const signedIn = new Lane()
const known = new Lane()
const strangers = new Lane()

function takeTurn(asker: Asker): Promise<void> | void {
  if (running < MAX_PARALLEL) {
    running++
    return
  }
  return new Promise<void>((start, refuse) => {
    if ('person' in asker) signedIn.join(asker.person, { start, refuse })
    else (asker.known ? known : strangers).join(asker.network, { start, refuse })
  })
}

async function derive(password: string, salt: Buffer, cost: typeof COST, length: number, asker: Asker): Promise<Buffer> {
  await takeTurn(asker)
  try {
    return await new Promise((resolve, reject) => {
      scrypt(password.normalize('NFKC'), salt, length, { ...cost, maxmem: 256 * cost.N * cost.r }, (error, key) => {
        if (error) reject(error)
        else resolve(key)
      })
    })
  }
  finally {
    // A finished hash hands its place to the next in line, or frees it.
    const next = signedIn.next() ?? known.next() ?? strangers.next()
    if (next) next.start()
    else running--
  }
}

export async function hashPassword(password: string, asker: Asker): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, COST, KEY_LENGTH, asker)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string, asker: Asker): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !key) throw new Error('Unknown password hash format')
  const expected = Buffer.from(key, 'base64url')
  const actual = await derive(password, Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) }, expected.length, asker)
  return timingSafeEqual(actual, expected)
}

let decoy: Promise<string> | undefined

/** Takes as long as a real check, so an unknown email answers no faster than a wrong password. */
export async function verifyNothing(password: string, asker: Asker): Promise<false> {
  decoy ??= hashPassword(randomBytes(16).toString('hex'), { person: 'nobody' })
  // Never kept when it failed, or no unknown email would get an answer again.
  decoy.catch(() => decoy = undefined)
  await verifyPassword(password, await decoy, asker)
  return false
}
