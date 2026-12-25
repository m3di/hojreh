import { lt } from 'drizzle-orm'
import { unusedClients } from './auth/oauth'
import type { Database } from './db/client'
import { alertLinks, alerts, approvals, mcpTokens, mediaUploads, oauthClients, oauthCodes, requests, sessions, themePreviews } from './db/schema'
import { REQUEST_LIFE } from './operations/request-id'
import { toOperationError } from './operations/runner'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** Deletes rows that have expired and that nothing looks at any more. */
export async function removeExpired(db: Database, now = Date.now()): Promise<void> {
  const ago = (time: number) => new Date(now - time)
  await db.delete(sessions).where(lt(sessions.expiresAt, ago(0)))
  await db.delete(mcpTokens).where(lt(mcpTokens.expiresAt, ago(0)))
  await db.delete(themePreviews).where(lt(themePreviews.expiresAt, ago(0)))
  await db.delete(requests).where(lt(requests.createdAt, ago(REQUEST_LIFE)))
  // Kept for a day after their five minutes, to notice a second use.
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, ago(DAY)))
  await db.delete(oauthClients).where(unusedClients(db, ago(7 * DAY)))
  // Kept for a day too, so that an agent learns that its address expired or was used.
  await db.delete(mediaUploads).where(lt(mediaUploads.expiresAt, ago(DAY)))
  await db.delete(alertLinks).where(lt(alertLinks.expiresAt, ago(DAY)))
  // What was sent is only kept so that nothing is sent twice.
  await db.delete(alerts).where(lt(alerts.at, ago(30 * DAY)))
  // The panel shows what was decided for a while. The audit log keeps it for good.
  await db.delete(approvals).where(lt(approvals.expiresAt, ago(90 * DAY)))
}

/** Cleans up now and every hour. Returns how to stop. */
export function startCleanup(db: Database): () => void {
  const clean = () => removeExpired(db).catch(error => void toOperationError(error, 'cleanup'))
  void clean()
  const timer = setInterval(clean, HOUR)
  timer.unref()
  return () => clearInterval(timer)
}
