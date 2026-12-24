import { and, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { staff } from '../db/schema'
import { OperationError } from '../operations/errors'
import { limitKey, networkOf } from '../security/address'
import { createRateLimiter } from '../security/rate-limit'
import { verifyNothing, verifyPassword } from './password'
import { createSession } from './sessions'

const WINDOW = 15 * 60 * 1000
const MAX_KNOWN = 1000

/**
 * Checks a password and opens a session. Attempts are limited per connection and per account from one
 * connection. There is no limit per account alone, because it would let a stranger lock the owner out.
 */
export function createLogin(db: Database) {
  const perConnection = createRateLimiter({ limit: 30, windowMs: WINDOW })
  const perAccount = createRateLimiter({ limit: 5, windowMs: WINDOW })

  /** Networks where somebody has signed in since the start. Their next sign-in does not wait behind strangers. */
  const known = new Set<string>()

  return async (input: { email: string, password: string, address: string }): Promise<string> => {
    const email = input.email.trim().toLowerCase()
    const connection = limitKey(input.address)
    const network = networkOf(input.address)
    const accountKey = `${connection} ${email}`
    // Counted before the slow check, so parallel attempts cannot slip through.
    const wait = perConnection.hit(connection) || perAccount.hit(accountKey)
    if (wait) throw new OperationError('rate_limited', 'Too many attempts', { retryAfterSeconds: wait })

    const [account] = await db.select().from(staff)
      .where(and(sql`lower(${staff.email}) = ${email}`, isNull(staff.disabledAt)))
    const asker = { network, known: known.has(network) }
    const valid = await (account ? verifyPassword(input.password, account.passwordHash, asker) : verifyNothing(input.password, asker))
      .catch((error) => {
        // The password was never looked at, so trying again must not use up the attempts.
        if (error instanceof OperationError) {
          perConnection.forgive(connection)
          perAccount.forgive(accountKey)
        }
        throw error
      })
    if (!account || !valid) throw new OperationError('unauthenticated', 'The email or password is wrong')

    perAccount.reset(accountKey)
    known.delete(network)
    known.add(network)
    if (known.size > MAX_KNOWN) known.delete(known.values().next().value!)
    return createSession(db, account)
  }
}
