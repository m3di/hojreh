import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Database } from '../db/client'
import { installation } from '../db/schema'
import { OperationError } from '../operations/errors'
import type { RunOperation } from '../operations/runner'
import { createFirstOwner } from '../operations/staff'
import { limitKey } from '../security/address'
import { createRateLimiter } from '../security/rate-limit'

const digest = (value: string) => createHash('sha256').update(value).digest()

export async function isSetupOpen(db: Database): Promise<boolean> {
  const [row] = await db.select().from(installation)
  return !!row && row.setupCompletedAt === null
}

/**
 * Creates the first owner in exchange for the setup token. The token is given by HOJREH_SETUP_TOKEN or
 * made at start and printed to the server log, so only someone who runs the server can use it.
 */
export function createSetup(db: Database, run: RunOperation, configuredToken: string | null) {
  const token = configuredToken ?? randomBytes(24).toString('base64url')
  const attempts = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 })

  return {
    /** Null when the token came from the environment, which must not be printed. */
    generatedToken: configuredToken ? null : token,
    async complete(input: { token: string, account: unknown, address: string }) {
      const wait = attempts.hit(limitKey(input.address))
      if (wait) throw new OperationError('rate_limited', 'Too many attempts', { retryAfterSeconds: wait })
      if (!await isSetupOpen(db)) throw new OperationError('setup_closed', 'This shop already has an owner')
      if (!timingSafeEqual(digest(input.token), digest(token))) {
        throw new OperationError('unauthenticated', 'The setup token is wrong')
      }
      return run(createFirstOwner, input.account, { type: 'system', reason: 'setup' })
    },
  }
}
