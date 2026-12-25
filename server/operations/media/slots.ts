import { createRateLimiter } from '../../security/rate-limit'
import type { Actor } from '../actor'
import { staffIdOf } from '../actor'
import { OperationError } from '../errors'

interface Limits {
  /** Pieces of work at the same time, in all and for one owner. */
  total: number
  perOwner: number
  /** Pieces of work that may wait for their turn, in all and for one owner, and how long. */
  waiting: number
  waitingPerOwner: number
  maxWaitMs: number
}

const busy = (seconds: number) => new OperationError(
  'rate_limited', `Too many files are being processed. Send at most a few at a time and try again in ${seconds} seconds.`, {
    reason: 'media_busy', retryAfterSeconds: seconds,
  })

/** Lets only so many pieces of work run at once. The others wait in line, and an owner cannot fill it alone. */
export function createSlots({ total, perOwner, waiting, waitingPerOwner, maxWaitMs }: Limits) {
  const running = new Map<string, number>()
  let queue: { owner: string, start: () => void }[] = []
  const of = (owner: string) => running.get(owner) ?? 0
  const all = () => [...running.values()].reduce((sum, count) => sum + count, 0)
  const isFree = (owner: string) => all() < total && of(owner) < perOwner
  const take = (owner: string) => void running.set(owner, of(owner) + 1)

  function release(owner: string) {
    if (of(owner) > 1) running.set(owner, of(owner) - 1)
    else running.delete(owner)
    const next = queue.find(item => isFree(item.owner))
    if (!next) return
    queue = queue.filter(item => item !== next)
    take(next.owner)
    next.start()
  }

  return async function withSlot<Result>(owner: string, work: () => Promise<Result>): Promise<Result> {
    if (isFree(owner)) {
      take(owner)
    }
    else {
      if (queue.length >= waiting || queue.filter(item => item.owner === owner).length >= waitingPerOwner) throw busy(10)
      await new Promise<void>((resolve, reject) => {
        const item = { owner, start() {
          clearTimeout(timer)
          resolve()
        } }
        const timer = setTimeout(() => {
          queue = queue.filter(other => other !== item)
          reject(busy(30))
        }, maxWaitMs)
        queue.push(item)
      })
    }
    try {
      return await work()
    }
    finally {
      release(owner)
    }
  }
}

/**
 * Files being received or downloaded. They go to disk, so this bounds disk space and connections, not memory. Agents have
 * places of their own: uploads of theirs that stand still must not keep people from using the panel.
 */
const places = () => createSlots({ total: 3, perOwner: 3, waiting: 20, waitingPerOwner: 20, maxWaitMs: 90_000 })
const transfers = { people: places(), agents: places() }

/** Uploads and imports together: by the person, and by all agents of a person. */
const perMinute = createRateLimiter({ limit: 120, windowMs: 60_000 })

/** Runs an upload or import when it is its turn, before any of the file is read. */
export async function withTransferSlot<Result>(actor: Actor, work: () => Promise<Result>): Promise<Result> {
  const owner = staffIdOf(actor) ?? actor.type
  const group = actor.type === 'mcp' ? 'agents' : 'people'
  const wait = perMinute.hit(`${group} ${owner}`)
  if (wait) throw busy(wait)
  return transfers[group](owner, work)
}

/**
 * Images being unpacked. One can need 200 MB for a moment, so this is what bounds memory: only here is a file
 * read into it. The line needs no limit, as nobody gets here without a transfer slot.
 */
const unpacking = createSlots({ total: 2, perOwner: 2, waiting: Infinity, waitingPerOwner: Infinity, maxWaitMs: 600_000 })

export const withImageSlot = <Result>(work: () => Promise<Result>) => unpacking('images', work)
