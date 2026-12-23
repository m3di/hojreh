import { DrizzleQueryError } from 'drizzle-orm'

/** PostgreSQL's code for a failure (SQLSTATE), or null when the server did not report one, as when a connection drops. */
export function sqlState(error: unknown): string | null {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (!(at instanceof DrizzleQueryError) && 'severity' in at && 'code' in at) return String(at.code)
  }
  return null
}

/** Deadlock and serialization failure: the transaction was rolled back, and the same work can succeed a moment later. */
export const canRetry = (error: unknown) => ['40P01', '40001'].includes(sqlState(error) ?? '')

/**
 * After the handler finished, only COMMIT can fail. A constraint or conflict that the server reports then means
 * "rolled back". Anything else, such as a lost connection, may have come after the change was saved.
 */
export const isCommitUnknown = (error: unknown) => !/^(?:23|40(?!003))/.test(sqlState(error) ?? '')

/** A short, growing and uneven pause, so that two transactions that collided do not collide again. */
export const pauseBeforeRetry = (attempt: number) => new Promise(resolve => setTimeout(resolve, 10 * 2 ** attempt * (1 + Math.random())))
