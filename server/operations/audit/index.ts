import { and, desc, eq, lt } from 'drizzle-orm'
import { z } from 'zod'
import { auditLog } from '../../db/schema'
import { defineOperation } from '../define'

export const listAudit = defineOperation({
  name: 'audit.list',
  description: 'What changed, who did it and the values before and after. Newest first.',
  kind: 'read',
  input: z.strictObject({
    target: z.string().max(200).optional().describe('Only changes of this reference, such as theme/draft'),
    before: z.int().optional().describe('Continue after the last id of the previous page'),
    limit: z.int().min(1).max(100).default(20),
  }),
  permission: 'audit.read',
  // Rows can name staff accounts, and later customers, which MCP must not expose.
  risk: 'never',
  run: (ctx, { target, before, limit }) => ctx.db.select().from(auditLog)
    .where(and(target ? eq(auditLog.target, target) : undefined, before ? lt(auditLog.id, before) : undefined))
    .orderBy(desc(auditLog.id))
    .limit(limit),
})

export const auditOperations = [listAudit] as const
