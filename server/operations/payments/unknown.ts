import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { personalField } from '../../../shared/private-fields'
import { unknownPayments } from '../../db/schema'
import { findDriver } from '../../drivers/registry'
import { CURRENCY } from '../catalog/inputs'
import type { AuditEntry, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'

export const listUnknownPayments = defineOperation({
  name: 'payments.list-unknown',
  description: 'Payments that a provider lists as made and never confirmed, and that this shop did not start: from another site with the same account, '
    + 'or from before a backup was restored. Amounts are in rials. The newest 100 that are not closed.',
  kind: 'read',
  input: noInput,
  permission: 'orders.read',
  risk: 'direct',
  async run(ctx) {
    const rows = await ctx.db.select().from(unknownPayments).where(isNull(unknownPayments.closedAt)).orderBy(desc(unknownPayments.id)).limit(100)
    return {
      currency: CURRENCY,
      payments: rows.map(({ id, driver, reference, amount, site, firstSeenAt, lastSeenAt }) => ({
        id, driver, name: findDriver('payment', driver)?.name ?? { en: driver }, reference, amount, site, firstSeenAt, lastSeenAt,
      })),
    }
  },
})

const closeInput = z.strictObject({ id: z.int().min(1), note: personalField(z.string().trim().min(1).max(500)).describe('What it was') })

async function planClose(ctx: ReviewContext, { id, note }: z.output<typeof closeInput>) {
  const [row] = await ctx.db.select().from(unknownPayments).where(and(eq(unknownPayments.id, id), isNull(unknownPayments.closedAt))).for('update')
  if (!row) throw new OperationError('not_found', `There is no open unknown payment ${id}. payments.list-unknown shows them.`)
  const entries: AuditEntry[] = [{ target: `unknown-payment/${id}`, before: { closed: false }, after: { closed: true, driver: row.driver, amount: row.amount, note } }]
  return entries
}

export const closeUnknownPayment = defineOperation({
  name: 'payments.close-unknown',
  description: 'Records that a person has found out what an unknown payment was. It moves no money.',
  kind: 'write',
  input: closeInput,
  permission: 'orders.write',
  risk: 'approval',
  review: planClose,
  async run(ctx, input) {
    const entries = await planClose(ctx, input)
    await ctx.db.update(unknownPayments).set({ closedAt: ctx.now }).where(eq(unknownPayments.id, input.id))
    entries.forEach(entry => ctx.audit(entry))
    return { id: input.id }
  },
})
