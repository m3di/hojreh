import { and, count, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { normalizeDigits } from '../../../shared/digits'
import { MAX_AMOUNT } from '../../../shared/selling'
import { referenceField, toReference } from '../../../shared/references'
import { discounts, orders } from '../../db/schema'
import { checkRevision } from '../catalog/categories'
import { CURRENCY } from '../catalog/inputs'
import { roundPrice } from '../catalog/prices'
import type { AuditEntry, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'

type Row = typeof discounts.$inferSelect

/** The same code for however it is typed: letter case, spaces, and Persian or Arabic digits do not matter. */
export const readCode = (text: string) => normalizeDigits(text.normalize('NFKC')).replace(/\s/g, '').toUpperCase()

const CODE = /^[\p{L}\p{N}_-]{3,30}$/u

/**
 * What a code takes off the goods. Rounded like changes of catalog prices, so that it is never more than the goods cost
 * and never raises the price, to whole tomans: with rials alone, a price in tomans would get a fraction.
 */
export function discountAmount({ kind, value }: Pick<Row, 'kind' | 'value'>, subtotal: number): number {
  const exact = kind === 'percent' ? subtotal * (100 - value) / 100 : subtotal - value
  return subtotal - Math.max(0, roundPrice(subtotal, exact, 10))
}

export type DiscountProblem = 'unknown' | 'not-yet' | 'ended' | 'minimum' | 'used-up' | 'used-by-you'

/** Orders that count against the limits. A cancelled or ended one gives its use back. */
const uses = (id: number, phone?: string) => and(eq(orders.discountId, id), ne(orders.fulfilment, 'cancelled'), phone ? eq(orders.phone, phone) : undefined)

/**
 * Finds a code and what speaks against using it. With `lock`, orders with the same code wait for each other until this
 * one is saved, so that the last use is given out once. `phone` is only known at checkout.
 */
export async function findDiscount(
  ctx: ReviewContext, code: string, options: { subtotal: number, phone?: string, lock?: boolean },
): Promise<{ row: Row | null, problem: DiscountProblem | null }> {
  const query = ctx.db.select().from(discounts).where(eq(discounts.code, code))
  const [row] = await (options.lock ? query.for('update') : query)
  if (!row?.active) return { row: null, problem: 'unknown' }
  const problem = async (): Promise<DiscountProblem | null> => {
    if (row.startsAt && row.startsAt > ctx.now) return 'not-yet'
    if (row.endsAt && row.endsAt <= ctx.now) return 'ended'
    if (options.subtotal < row.minimum) return 'minimum'
    if (row.totalLimit !== null && await ctx.db.$count(orders, uses(row.id)) >= row.totalLimit) return 'used-up'
    if (row.phoneLimit !== null && options.phone && await ctx.db.$count(orders, uses(row.id, options.phone)) >= row.phoneLimit) return 'used-by-you'
    return null
  }
  return { row, problem: await problem() }
}

const moment = z.iso.datetime({ offset: true }).transform(text => new Date(text))

const fields = {
  minimum: z.int().min(0).max(MAX_AMOUNT).describe('Goods must cost at least this many rials'),
  startsAt: moment.nullable().describe('Such as 2027-03-20T00:00:00+03:30; null for at once'),
  endsAt: moment.nullable().describe('From this moment on it does not work any more; null for never'),
  totalLimit: z.int().min(1).max(1_000_000).nullable().describe('In how many orders it can be used; null for no limit'),
  phoneLimit: z.int().min(1).max(1000).nullable().describe('In how many orders with the same phone number; null for no limit'),
  active: z.boolean(),
}

const view = (row: Row, used?: number) => ({
  ref: toReference('D', row.id),
  code: row.code,
  kind: row.kind,
  value: row.value,
  minimum: row.minimum,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  totalLimit: row.totalLimit,
  phoneLimit: row.phoneLimit,
  active: row.active,
  revision: row.revision,
  ...used !== undefined && { used },
})

function checkDates({ startsAt, endsAt }: Pick<Row, 'startsAt' | 'endsAt'>) {
  if (startsAt && endsAt && endsAt <= startsAt) throw new OperationError('invalid_input', 'endsAt must be after startsAt.')
}

const noDiscount = (id: number) => new OperationError('not_found', `There is no discount code ${toReference('D', id)}. discounts.list shows what exists.`)

export const listDiscounts = defineOperation({
  name: 'discounts.list',
  description: 'Discount codes, newest first, with their limits and in how many orders each is used. Amounts are in rials.',
  kind: 'read',
  input: z.strictObject({
    before: referenceField('D', 'To get the next page: the `next` of the last one').optional(),
    limit: z.int().min(1).max(100).default(50),
  }),
  permission: 'discounts.read',
  risk: 'direct',
  async run(ctx, { before, limit }) {
    const rows = await ctx.db.select().from(discounts).where(before ? lt(discounts.id, before) : undefined).orderBy(desc(discounts.id)).limit(limit + 1)
    const page = rows.slice(0, limit)
    const used = page.length
      ? await ctx.db.select({ id: orders.discountId, count: count() }).from(orders)
          .where(and(inArray(orders.discountId, page.map(row => row.id)), ne(orders.fulfilment, 'cancelled'))).groupBy(orders.discountId)
      : []
    return {
      currency: CURRENCY,
      discounts: page.map(row => view(row, used.find(item => item.id === row.id)?.count ?? 0)),
      next: rows.length > limit ? toReference('D', page.at(-1)!.id) : null,
    }
  },
})

export const getDiscount = defineOperation({
  name: 'discounts.get',
  description: 'One discount code with its limits and in how many orders it is used. Amounts are in rials.',
  kind: 'read',
  input: z.strictObject({ discount: referenceField('D') }),
  permission: 'discounts.read',
  risk: 'direct',
  async run(ctx, { discount }) {
    const [row] = await ctx.db.select().from(discounts).where(eq(discounts.id, discount))
    if (!row) throw noDiscount(discount)
    return { currency: CURRENCY, ...view(row), used: await ctx.db.$count(orders, uses(discount)) }
  },
})

/** Whether a code can take more than half off. An amount cannot when the goods have to cost at least twice as much. */
const isGenerous = ({ kind, value, minimum }: Pick<Row, 'kind' | 'value' | 'minimum'>) => kind === 'percent' ? value > 50 : minimum < value * 2

/** Whether more people can use a code than before. Nothing before: it is new. */
function isLooser(after: Row, before?: Row): boolean {
  if (!before?.active) return true
  const start = (row: Row) => row.startsAt?.getTime() ?? -Infinity
  const end = (row: Row) => row.endsAt?.getTime() ?? Infinity
  const limit = (count: number | null) => count ?? Infinity
  return after.minimum < before.minimum || start(after) < start(before) || end(after) > end(before)
    || limit(after.totalLimit) > limit(before.totalLimit) || limit(after.phoneLimit) > limit(before.phoneLimit)
}

const needsApproval = {
  when: 'an active code can take more than half off: a percentage above 50, or an amount without a minimum of at least twice as much. '
    + 'Making such a code stricter is direct',
  check: async (_ctx: ReviewContext, entries: AuditEntry[]) => entries.some(({ before, after }) =>
    (after as Row).active && isGenerous(after as Row) && isLooser(after as Row, before as Row | undefined)),
}

/** Fields without a value are not shown, and here that is what matters. */
const limitFacts = async (_ctx: ReviewContext, _input: unknown, changes: AuditEntry[]) => ({
  notes: changes.some(({ after }) => (after as Row).totalLimit === null && (after as Row).endsAt === null) ? ['discount-without-limit'] : [],
})

export const createDiscount = defineOperation({
  name: 'discounts.create',
  description: 'Adds a discount code that customers enter in the basket. It works at once unless startsAt or active say otherwise. '
    + 'It is taken off the goods, never off the delivery, and never more than the goods cost.',
  kind: 'write',
  input: z.strictObject({
    code: z.string().max(60).transform(readCode).pipe(z.string().regex(CODE, 'Use 3 to 30 letters, digits, - or _')).describe('Letter case does not matter, such as NOWRUZ'),
    kind: z.enum(['percent', 'amount']),
    value: z.int().min(1).max(MAX_AMOUNT).describe('A whole percentage from 1 to 100, or rials'),
    minimum: fields.minimum.default(0),
    startsAt: fields.startsAt.default(null),
    endsAt: fields.endsAt.default(null),
    totalLimit: fields.totalLimit.default(null),
    phoneLimit: fields.phoneLimit.default(null),
    active: fields.active.default(true),
  }).refine(({ kind, value }) => kind === 'amount' || value <= 100, { path: ['value'], message: 'A percentage is at most 100' }),
  permission: 'discounts.write',
  risk: 'direct',
  destructive: false,
  needsApproval,
  facts: limitFacts,
  newReferences: ['ref'],
  async run(ctx, input) {
    checkDates(input)
    const [row] = await ctx.db.insert(discounts).values({ ...input, createdAt: ctx.now }).onConflictDoNothing().returning()
    if (!row) throw new OperationError('conflict', `There is already a code ${input.code}. Change it with discounts.update.`, { reason: 'code_taken' })
    ctx.audit({ target: toReference('D', row.id), newTarget: 'new-discount', after: view(row) })
    return view(row)
  },
})

async function lockDiscount(ctx: ReviewContext, id: number): Promise<Row> {
  const [row] = await ctx.db.select().from(discounts).where(eq(discounts.id, id)).for('update')
  if (!row) throw noDiscount(id)
  return row
}

export const updateDiscount = defineOperation({
  name: 'discounts.update',
  description: 'Changes the conditions of a discount code, or turns it off with active. Send only what changes. What it takes off '
    + 'cannot change: turn it off and add another. Orders that used it stay as they are.',
  kind: 'write',
  input: z.strictObject({
    discount: referenceField('D'),
    expectedRevision: z.int().min(1).optional().describe('The revision you read. The change is refused if someone saved in between'),
    minimum: fields.minimum.optional(),
    startsAt: fields.startsAt.optional(),
    endsAt: fields.endsAt.optional(),
    totalLimit: fields.totalLimit.optional(),
    phoneLimit: fields.phoneLimit.optional(),
    active: fields.active.optional(),
  }),
  permission: 'discounts.write',
  risk: 'direct',
  needsApproval,
  facts: limitFacts,
  async run(ctx, { discount, expectedRevision, ...patch }) {
    const before = await lockDiscount(ctx, discount)
    checkRevision(toReference('D', discount), expectedRevision, before.revision)
    const next = { ...before, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
    checkDates(next)
    const [after] = await ctx.db.update(discounts).set({ ...patch, revision: sql`${discounts.revision} + 1` }).where(eq(discounts.id, discount)).returning()
    ctx.audit({ target: toReference('D', discount), before: view(before), after: view(after!) })
    return view(after!)
  },
})

export const deleteDiscount = defineOperation({
  name: 'discounts.delete',
  description: 'Deletes a discount code for good. Orders that used it keep their price. To only stop it, set active to false with discounts.update.',
  kind: 'write',
  input: z.strictObject({ discount: referenceField('D') }),
  permission: 'discounts.write',
  risk: 'approval',
  review: async (ctx, { discount }) => [{ target: toReference('D', discount), before: view(await lockDiscount(ctx, discount)) }],
  async facts(ctx, { discount }) {
    return { summary: [{ name: 'uses', value: await ctx.db.$count(orders, uses(discount)) }] }
  },
  async run(ctx, { discount }) {
    const before = await lockDiscount(ctx, discount)
    await ctx.db.delete(discounts).where(eq(discounts.id, discount))
    ctx.audit({ target: toReference('D', discount), before: view(before) })
    return { deleted: toReference('D', discount) }
  },
})

export const discountOperations = [listDiscounts, getDiscount, createDiscount, updateDiscount, deleteDiscount] as const
