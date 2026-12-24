import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { ROLES } from '../../../shared/permissions'
import type { Role } from '../../../shared/permissions'
import { secretField } from '../../../shared/private-fields'
import { endConnection } from '../../auth/connections'
import { hashPassword } from '../../auth/password'
import { installation, mcpConnections, staff } from '../../db/schema'
import { actorLabel, staffIdOf } from '../actor'
import { defineOperation } from '../define'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'
import { accountOperations, endSessions } from './account'

const nameField = z.string().trim().min(1).max(100)
const emailField = z.email().max(200).transform(value => value.toLowerCase())
const newPassword = secretField('At least 12 characters', { min: 12, max: 200 })

const account = z.strictObject({ name: nameField, email: emailField, password: newPassword })

const emailTaken = () => new OperationError('conflict', 'Someone already uses this email', { reason: 'email_taken' })

async function insertStaff(ctx: OperationContext, input: z.output<typeof account>, role: Role) {
  const [created] = await ctx.db.insert(staff)
    .values({ name: input.name, email: input.email, role, passwordHash: await hashPassword(input.password) })
    .onConflictDoNothing()
    .returning({ id: staff.id, name: staff.name, email: staff.email, role: staff.role })
  if (!created) throw emailTaken()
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

type StaffRow = typeof staff.$inferSelect

const staffField = z.uuid().describe('Id of the account, from staff.list')

const view = ({ id, name, email, role, disabledAt }: StaffRow) => ({ id, name, email, role, disabled: disabledAt !== null })

/**
 * Reads an account for changing it. The owners are locked first, always all of them and in one order, so two
 * owners who remove each other at the same moment wait here and the second finds what the first did.
 */
async function lockAccount(ctx: OperationContext, id: string) {
  const owners = await ctx.db.select({ id: staff.id }).from(staff)
    .where(and(eq(staff.role, 'owner'), isNull(staff.disabledAt))).orderBy(staff.id).for('update')
  const [row] = await ctx.db.select().from(staff).where(eq(staff.id, id)).for('update')
  if (!row) throw new OperationError('not_found', 'There is no such account')
  // Whoever asks may have lost the role while waiting for the lock.
  if (ctx.actor.type === 'staff' && !owners.some(owner => owner.id === staffIdOf(ctx.actor))) {
    throw new OperationError('forbidden', 'Only an owner manages accounts')
  }
  return { row, isLastOwner: owners.length === 1 && owners[0]!.id === id }
}

/** Ends all agents of a person for good. Returns how many. */
async function endAgents(ctx: OperationContext, staffId: string): Promise<number> {
  const active = await ctx.db.select({ id: mcpConnections.id }).from(mcpConnections)
    .where(and(eq(mcpConnections.staffId, staffId), isNull(mcpConnections.revokedAt))).orderBy(mcpConnections.id)
  let ended = 0
  for (const { id } of active) {
    if (await endConnection(ctx.db, id, { now: ctx.now, label: actorLabel(ctx.actor) })) ended++
  }
  return ended
}

function refuseOwn(ctx: OperationContext, id: string, what: string) {
  if (staffIdOf(ctx.actor) === id) throw new OperationError('forbidden', `Nobody can ${what}. Another owner has to do it`, { reason: 'own_account' })
}

const lastOwner = () => new OperationError('conflict', 'This is the only owner. Make somebody else an owner first', { reason: 'last_owner' })

export const updateStaff = defineOperation({
  name: 'staff.update',
  description: 'Changes the name, email or role of an account. Nobody changes their own role, and one owner always remains.',
  kind: 'write',
  input: z.strictObject({
    staff: staffField, name: nameField.optional(), email: emailField.optional(), role: z.enum(ROLES).optional(),
  }),
  permission: 'staff.manage',
  risk: 'never',
  async run(ctx, { staff: id, name, email, role }) {
    const { row, isLastOwner } = await lockAccount(ctx, id)
    if (role && role !== row.role) {
      refuseOwn(ctx, id, 'change their own role')
      if (isLastOwner) throw lastOwner()
    }
    if (email && email !== row.email) {
      const [other] = await ctx.db.select({ id: staff.id }).from(staff).where(and(sql`lower(${staff.email}) = ${email}`, ne(staff.id, id)))
      if (other) throw emailTaken()
    }
    const [after] = await ctx.db.update(staff).set({
      name: name ?? row.name, email: email ?? row.email, role: role ?? row.role,
    }).where(eq(staff.id, id)).returning()
    ctx.audit({ target: `staff/${id}`, before: view(row), after: view(after!) })
    return view(after!)
  },
})

export const setStaffDisabled = defineOperation({
  name: 'staff.set-disabled',
  description: 'Closes an account, which signs it out and ends its agents at once, or opens it again.',
  kind: 'write',
  input: z.strictObject({ staff: staffField, disabled: z.boolean() }),
  permission: 'staff.manage',
  risk: 'never',
  async run(ctx, { staff: id, disabled }) {
    const { row, isLastOwner } = await lockAccount(ctx, id)
    let connectionsEnded = 0
    if (disabled) {
      refuseOwn(ctx, id, 'close their own account')
      if (isLastOwner) throw lastOwner()
      await endSessions(ctx, id)
      // For good, or an agent would be back unnoticed when the account is opened again.
      connectionsEnded = await endAgents(ctx, id)
    }
    const [after] = await ctx.db.update(staff).set({ disabledAt: disabled ? row.disabledAt ?? ctx.now : null }).where(eq(staff.id, id)).returning()
    ctx.audit({ target: `staff/${id}`, before: view(row), after: { ...view(after!), ...connectionsEnded ? { connectionsEnded } : {} } })
    return { ...view(after!), connectionsEnded }
  },
})

export const resetStaffPassword = defineOperation({
  name: 'staff.reset-password',
  description: 'Gives an account a new password, signs it out everywhere and ends its agents. For one\'s own, use account.change-password.',
  kind: 'write',
  input: z.strictObject({ staff: staffField, password: newPassword }),
  permission: 'staff.manage',
  risk: 'never',
  prepare: (_ctx, { password }) => hashPassword(password),
  async run(ctx, { staff: id }, passwordHash) {
    // This asks for no present password, so for one's own account an unlocked screen would be enough.
    refuseOwn(ctx, id, 'reset their own password')
    const { row } = await lockAccount(ctx, id)
    await ctx.db.update(staff).set({ passwordHash }).where(eq(staff.id, id))
    const sessionsEnded = await endSessions(ctx, id)
    // Whoever knew the old password may have connected them.
    const connectionsEnded = await endAgents(ctx, id)
    ctx.audit({ target: `staff/${id}`, after: { passwordReset: true, sessionsEnded, connectionsEnded } })
    return { ...view(row), sessionsEnded, connectionsEnded }
  },
})

export const staffOperations = [
  createStaff, createFirstOwner, listStaff, updateStaff, setStaffDisabled, resetStaffPassword, ...accountOperations,
] as const
