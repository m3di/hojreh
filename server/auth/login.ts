import { and, isNull, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { staff } from '../db/schema'
import { OperationError } from '../operations/errors'
import { createRateLimiter } from '../security/rate-limit'
import { verifyNothing, verifyPassword } from './password'
import { createSession } from './sessions'

const WINDOW = 15 * 60 * 1000

/**
 * Checks a password and opens a session. Attempts are limited per address and per account from one
 * address. There is no limit per account alone, because it would let a stranger lock the owner out.
 */
export function createLogin(db: Database) {
  const perAddress = createRateLimiter({ limit: 30, windowMs: WINDOW })
  const perAccount = createRateLimiter({ limit: 5, windowMs: WINDOW })

  return async (input: { email: string, password: string, address: string }): Promise<string> => {
    const email = input.email.trim().toLowerCase()
    const accountKey = `${input.address} ${email}`
    // Counted before the slow check, so parallel attempts cannot slip through.
    const wait = perAddress.hit(input.address) || perAccount.hit(accountKey)
    if (wait) throw new OperationError('rate_limited', 'Too many attempts', { retryAfterSeconds: wait })

    const [account] = await db.select().from(staff)
      .where(and(sql`lower(${staff.email}) = ${email}`, isNull(staff.disabledAt)))
    const valid = account
      ? await verifyPassword(input.password, account.passwordHash)
      : await verifyNothing(input.password)
    if (!account || !valid) throw new OperationError('unauthenticated', 'The email or password is wrong')

    perAccount.reset(accountKey)
    return createSession(db, account)
  }
}
