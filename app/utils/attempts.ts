import { apiFailure, isUnanswered } from './failure'

/** The server forgets an id after a day. A little less, so that both always agree. */
const ATTEMPT_LIFE = 23 * 60 * 60 * 1000

/** `crypto.randomUUID` is missing on plain http, as on a shop in a home network. */
export const newRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')

/** Turned away before the server looked for an earlier attempt, so this says nothing about whether that one was done. */
const EARLY = ['unauthenticated', 'forbidden', 'rate_limited', 'invalid_input']

/** After a lost answer, still nobody knows. */
export const isUndecided = (error: unknown) => isUnanswered(error) || EARLY.includes(apiFailure(error).code)

/**
 * The request ids of one open form, dialog or page. After a lost answer the next attempt of the same operation has the
 * same id, whatever is in it by then: the server repeats its answer, does it for the first time, or says that something
 * else was saved before (`request_id_reused`, with `saved`). A new form starts anew, as doing the same again is then meant.
 */
export function createAttempts(now = Date.now) {
  const lost = new Map<string, { id: string, at: number }>()
  return {
    idFor(operation: string): string {
      const known = lost.get(operation)
      return known && now() - known.at < ATTEMPT_LIFE ? known.id : newRequestId()
    },
    done: (operation: string) => void lost.delete(operation),
    failed(operation: string, id: string, error: unknown) {
      if (lost.get(operation)?.id === id) {
        if (!isUndecided(error)) lost.delete(operation)
      }
      else if (isUnanswered(error)) lost.set(operation, { id, at: now() })
    },
    /** What is done next is meant as something new. */
    forget: () => lost.clear(),
  }
}

/** What an earlier attempt saved, when the server refused this one because of it. */
export function savedBefore<Result>(error: unknown): Result | undefined {
  const { details } = apiFailure(error)
  return details?.reason === 'request_id_reused' ? details.saved as Result | undefined : undefined
}
