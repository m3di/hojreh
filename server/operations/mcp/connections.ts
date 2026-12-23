import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { PERMISSIONS } from '../../../shared/permissions'
import { endConnection, insertConnection, mcpResource } from '../../auth/connections'
import { mcpConnections, mcpTokens, staff } from '../../db/schema'
import { describeScopes, offeredScopes } from '../../mcp/scopes'
import { getConfig } from '../../runtime'
import { hashToken, newToken } from '../../security/tokens'
import { actorLabel, hasPermission, staffIdOf } from '../actor'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'

const DAY = 24 * 60 * 60 * 1000

/** People see their own connections; those who manage connections see everyone's. */
const visible = (ctx: OperationContext) =>
  hasPermission(ctx.actor, 'mcp.manage') ? undefined : eq(mcpConnections.staffId, staffIdOf(ctx.actor)!)

export const listConnections = defineOperation({
  name: 'connections.list',
  description: 'Agents that can use this shop now, newest first, and what a new one may be given.',
  kind: 'read',
  input: noInput,
  permission: 'mcp.connect',
  risk: 'never',
  async run(ctx) {
    if (ctx.actor.type !== 'staff') throw new OperationError('forbidden', 'Only staff have connections')
    const connections = await ctx.db.select({
      reference: mcpConnections.id,
      name: mcpConnections.name,
      kind: mcpConnections.kind,
      person: staff.name,
      scopes: mcpConnections.scopes,
      createdAt: mcpConnections.createdAt,
      lastUsedAt: mcpConnections.lastUsedAt,
      expiresAt: mcpConnections.expiresAt,
    }).from(mcpConnections).innerJoin(staff, eq(staff.id, mcpConnections.staffId))
      .where(and(isNull(mcpConnections.revokedAt), gt(mcpConnections.expiresAt, ctx.now), visible(ctx)))
      .orderBy(desc(mcpConnections.createdAt)).limit(200)
    return { endpoint: mcpResource(getConfig().url), scopes: describeScopes(ctx.actor.role), connections }
  },
})

export const revokeConnection = defineOperation({
  name: 'connections.revoke',
  description: 'Ends an agent\'s access at once.',
  kind: 'write',
  input: z.strictObject({ reference: z.string().max(20) }),
  permission: 'mcp.connect',
  risk: 'never',
  async run(ctx, { reference }) {
    const [row] = await ctx.db.select().from(mcpConnections).where(and(eq(mcpConnections.id, reference), visible(ctx)))
    if (!row || !await endConnection(ctx.db, reference, { now: ctx.now, label: actorLabel(ctx.actor) })) {
      throw new OperationError('not_found', `There is no active connection ${reference}`)
    }
    ctx.audit({ target: `connection/${reference}`, before: { app: row.name, scopes: row.scopes } })
    return { reference }
  },
})

export const createAccessToken = defineOperation({
  name: 'connections.create-token',
  description: 'Makes a personal access token for an agent that cannot sign in by itself. The token is shown once.',
  kind: 'write',
  input: z.strictObject({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
    days: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90),
  }),
  permission: 'mcp.connect',
  risk: 'never',
  async run(ctx, { name, scopes, days }) {
    if (ctx.actor.type !== 'staff') throw new OperationError('forbidden', 'Only staff can create tokens')
    const allowed = offeredScopes(ctx.actor.role)
    const extra = scopes.filter(scope => !allowed.includes(scope))
    if (extra.length) throw new OperationError('forbidden', `Your role does not allow: ${extra.join(', ')}`)
    const granted = allowed.filter(scope => scopes.includes(scope))
    const expiresAt = new Date(ctx.now.getTime() + days * DAY)
    const token = newToken('pat')
    ctx.markSecret(token)
    const reference = await insertConnection(ctx.db, { staffId: ctx.actor.staffId, kind: 'token', name, scopes: granted, expiresAt })
    await ctx.db.insert(mcpTokens).values({
      tokenHash: hashToken(token), connectionId: reference, kind: 'personal', resource: mcpResource(getConfig().url), expiresAt,
    })
    ctx.audit({ target: `connection/${reference}`, after: { app: name, scopes: granted, days } })
    return { reference, token, expiresAt }
  },
})
