import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { OperationError } from '../operations/errors'

/** OWASP's scrypt setting for 64 MB. The parameters are stored with each hash, so they can be raised. */
const COST = { N: 2 ** 16, r: 8, p: 2 }
const KEY_LENGTH = 32

/** Each hash takes 64 MB, so only a few run at once; the rest wait. */
const MAX_PARALLEL = 2
/** How many sign-ins may wait. With two at a time the last of them waits for a few seconds. */
const MAX_WAITING = 40
const MAX_WAITING_PER_NETWORK = 3

/** Where a sign-in comes from. Leave it out for a person who is signed in already: those never wait behind strangers. */
export interface Asker {
  network: string
  /** Somebody has signed in from there before, so it goes ahead of the others and has places of its own. */
  known: boolean
}

interface Waiting { start: () => void, refuse: (error: Error) => void }

/**
 * Strangers can send wrong passwords without end, so their places are shared out: a few for each network, and the networks take
 * turns. When all places are taken, the network with the most waiting gives one up, or else one at random does, so that
 * whoever is new always has a chance.
 */
class Lane {
  readonly #networks = new Map<string, Waiting[]>()
  #count = 0

  join(network: string, waiting: Waiting): void {
    const own = this.#networks.get(network) ?? []
    if (own.length >= MAX_WAITING_PER_NETWORK) throw tooBusy()
    if (this.#count >= MAX_WAITING) this.#dropOne()
    // Read again: the one dropped may have been the last of this network.
    this.#networks.set(network, [...this.#networks.get(network) ?? [], waiting])
    this.#count++
  }

  #dropOne() {
    const most = Math.max(...[...this.#networks.values()].map(list => list.length))
    const candidates = [...this.#networks.entries()].filter(([, list]) => list.length === most)
    const [network, list] = candidates[Math.floor(Math.random() * candidates.length)]!
    list.pop()!.refuse(tooBusy())
    if (!list.length) this.#networks.delete(network)
    this.#count--
  }

  next(): Waiting | undefined {
    const [first] = this.#networks
    if (!first) return undefined
    const [network, [waiting, ...rest]] = first
    this.#networks.delete(network)
    if (rest.length) this.#networks.set(network, rest)
    this.#count--
    return waiting
  }
}

const tooBusy = () => new OperationError('rate_limited', 'Too many people are signing in. Try again in a moment', { reason: 'busy', retryAfterSeconds: 3 })

let running = 0
const signedIn: Waiting[] = []
const known = new Lane()
const strangers = new Lane()

function takeTurn(asker: Asker | undefined): Promise<void> | void {
  if (running < MAX_PARALLEL) {
    running++
    return
  }
  return new Promise<void>((start, refuse) => {
    if (!asker) signedIn.push({ start, refuse })
    else (asker.known ? known : strangers).join(asker.network, { start, refuse })
  })
}

async function derive(password: string, salt: Buffer, cost: typeof COST, length: number, asker?: Asker): Promise<Buffer> {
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
    const next = signedIn.shift() ?? known.next() ?? strangers.next()
    if (next) next.start()
    else running--
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, COST, KEY_LENGTH)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string, asker?: Asker): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !key) throw new Error('Unknown password hash format')
  const expected = Buffer.from(key, 'base64url')
  const actual = await derive(password, Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) }, expected.length, asker)
  return timingSafeEqual(actual, expected)
}

let decoy: Promise<string> | undefined

/** Takes as long as a real check, so an unknown email answers no faster than a wrong password. */
export async function verifyNothing(password: string, asker?: Asker): Promise<false> {
  decoy ??= hashPassword(randomBytes(16).toString('hex'))
  await verifyPassword(password, await decoy, asker)
  return false
}
