import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { ROLES } from '../../../shared/permissions'
import type { Role } from '../../../shared/permissions'
import { secretField } from '../../../shared/private-fields'
import { hashPassword } from '../../auth/password'
import { installation, staff } from '../../db/schema'
import { defineOperation } from '../define'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'

const account = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(200).transform(value => value.toLowerCase()),
  password: secretField('At least 12 characters', { min: 12, max: 200 }),
})

async function insertStaff(ctx: OperationContext, input: z.output<typeof account>, role: Role) {
  const [created] = await ctx.db.insert(staff)
    .values({ name: input.name, email: input.email, role, passwordHash: await hashPassword(input.password) })
    .onConflictDoNothing()
    .returning({ id: staff.id, name: staff.name, email: staff.email, role: staff.role })
  if (!created) throw new OperationError('conflict', 'Someone already uses this email')
  ctx.audit({ target: `staff/${created.id}`, after: created })
  return created
}

export const createStaff = defineOperation({
  name: 'staff.create',
  description: 'Adds a staff account.',
  kind: 'write',
  input: account.extend({ role: z.enum(ROLES) }),
  permission: 'staff.manage',
  risk: 'never',
  run: (ctx, { role, ...input }) => insertStaff(ctx, input, role),
})

/** Setup runs this as the system actor, after checking the setup token. */
export const createFirstOwner = defineOperation({
  name: 'staff.create-first-owner',
  description: 'Creates the owner of a new shop and closes setup for good.',
  kind: 'write',
  input: account,
  permission: 'staff.manage',
  risk: 'never',
  async run(ctx, input) {
    // The row lock makes a second request wait here and then find setup closed.
    const [row] = await ctx.db.select().from(installation).where(eq(installation.id, 1)).for('update')
    if (!row || row.setupCompletedAt) throw new OperationError('setup_closed', 'This shop already has an owner')
    await ctx.db.update(installation).set({ setupCompletedAt: ctx.now })
    return insertStaff(ctx, input, 'owner')
  },
})

export const listStaff = defineOperation({
  name: 'staff.list',
  description: 'Staff accounts and roles.',
  kind: 'read',
  input: z.strictObject({}),
  permission: 'staff.manage',
  risk: 'never',
  run: ctx => ctx.db.select({
    id: staff.id, name: staff.name, email: staff.email, role: staff.role, disabled: sql<boolean>`${staff.disabledAt} is not null`,
  }).from(staff).orderBy(staff.createdAt),
})

export const staffOperations = [createStaff, createFirstOwner, listStaff] as const
