import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
import type { Permission, Role } from '../../shared/permissions'
import type { Database, Transaction } from '../db/client'
import { approvals, mcpConnections, mcpTokens, mediaUploads, staff, themePreviews } from '../db/schema'
import type { Actor } from '../operations/actor'
import { hashToken, newReference } from '../security/tokens'

export type McpActor = Extract<Actor, { type: 'mcp' }>

/** Saves a write on every call. */
const TOUCH_EVERY = 5 * 60 * 1000

/** The address tokens are issued for. A token made for another address is refused, also after the shop moves. */
export const mcpResource = (url: string) => `${url}/mcp`

export async function insertConnection(tx: Transaction, values: Omit<typeof mcpConnections.$inferInsert, 'id'>): Promise<string> {
  const id = newReference('C')
  await tx.insert(mcpConnections).values({ ...values, id })
  return id
}

/** For a query that joins a connection with its person. */
export const stillActive = (now: Date) =>
  [isNull(mcpConnections.revokedAt), gt(mcpConnections.expiresAt, now), isNull(staff.disabledAt)]

export const connectionActor = ({ connection, staffName, role }: {
  connection: typeof mcpConnections.$inferSelect
  staffName: string
  role: Role
}): McpActor => ({
  type: 'mcp',
  connectionId: connection.id,
  client: connection.name,
  staffId: connection.staffId,
  name: staffName,
  role,
  scopes: new Set<Permission>([...connection.scopes, 'mcp.connect']),
})

/** The agent behind a bearer token, with its person's role as it is now. Null when anything has ended. */
export async function readConnection(db: Database, token: string, resource: string): Promise<McpActor | null> {
  const now = Date.now()
  const [row] = await db
    .select({ connection: mcpConnections, staffName: staff.name, role: staff.role })
    .from(mcpTokens)
    .innerJoin(mcpConnections, eq(mcpConnections.id, mcpTokens.connectionId))
    .innerJoin(staff, eq(staff.id, mcpConnections.staffId))
    .where(and(
      eq(mcpTokens.tokenHash, hashToken(token)),
      inArray(mcpTokens.kind, ['access', 'personal']),
      eq(mcpTokens.resource, resource),
      gt(mcpTokens.expiresAt, new Date(now)),
      ...stillActive(new Date(now)),
    ))
  if (!row) return null
  const { connection } = row
  if (now - (connection.lastUsedAt?.getTime() ?? 0) > TOUCH_EVERY) {
    await db.update(mcpConnections).set({ lastUsedAt: new Date(now) }).where(eq(mcpConnections.id, connection.id))
  }
  return connectionActor(row)
}

/**
 * Ends a connection at once, with its tokens, preview links, upload addresses and waiting requests. The caller records it in the
 * audit log. Returns false when it had already ended.
 */
export async function endConnection(tx: Transaction, id: string, by: { now: Date, label: string }): Promise<boolean> {
  const ended = await tx.update(mcpConnections).set({ revokedAt: by.now })
    .where(and(eq(mcpConnections.id, id), isNull(mcpConnections.revokedAt))).returning({ id: mcpConnections.id })
  if (!ended.length) return false
  await tx.delete(mcpTokens).where(eq(mcpTokens.connectionId, id))
  await tx.delete(mediaUploads).where(eq(mediaUploads.connectionId, id))
  await tx.delete(themePreviews).where(eq(themePreviews.connectionId, id))
  await tx.update(approvals).set({ status: 'rejected', decidedAt: by.now, decidedBy: by.label })
    .where(and(eq(approvals.connectionId, id), eq(approvals.status, 'pending')))
  return true
}
