import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { mergePatch } from '../../../shared/merge-patch'
import { describeDriver, destinationFieldNames, drivers, findDriver, isTestDriver, readSecrets, secretFieldNames, secretName } from '../../drivers/registry'
import { driverSettings, secrets } from '../../db/schema'
import { getDriverRuntime, getSecretBox } from '../../runtime'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'
import { publicIssues } from '../runner'

export const listDrivers = defineOperation({
  name: 'drivers.list',
  description: 'Payment, messaging, shipping and storage drivers, their options, and which are ready. Secrets are never shown. The owner sets up ways to pay at /panel/payment-methods, and no tool does: a person decides where the money goes.',
  kind: 'read',
  input: noInput,
  permission: 'drivers.manage',
  risk: 'direct',
  async run(ctx) {
    const rows = await ctx.db.select().from(driverSettings)
    return Promise.all(drivers.map(async (driver) => {
      const { values, unreadable } = await readSecrets(ctx.db, driver, getSecretBox())
      const row = rows.find(item => item.kind === driver.kind && item.driver === driver.id)
      return {
        ...describeDriver(driver),
        enabled: driver.alwaysOn || (row?.enabled ?? false),
        /** Orders paid this way with these settings are no real ones. */
        test: isTestDriver(driver, row?.settings ?? {}, getDriverRuntime()),
        settings: row?.settings ?? {},
        secretsSet: Object.keys(values),
        /** Stored with another HOJREH_SECRET_KEY, so they have to be entered again. */
        secretsUnreadable: unreadable,
      }
    }))
  },
})

export const configureDriver = defineOperation({
  name: 'drivers.configure',
  description: 'Saves a driver\'s settings and secrets, and turns it on or off.',
  kind: 'write',
  input: z.strictObject({
    kind: z.enum(['payment', 'messaging', 'shipping', 'storage']),
    id: z.string().max(50),
    enabled: z.boolean().optional(),
    patch: z.record(z.string(), z.unknown()).default({})
      .describe('Settings to change; null removes one. Secrets left out keep their stored value'),
  }),
  permission: 'drivers.manage',
  // Secrets are entered only in the panel.
  risk: 'never',
  async run(ctx, { kind, id, enabled, patch }) {
    const driver = findDriver(kind, id)
    if (!driver) throw new OperationError('not_found', `There is no ${kind} driver named ${id}`)
    const secretFields = secretFieldNames(driver)
    for (const field of secretFields) {
      if (typeof patch[field] === 'string') ctx.markSecret(patch[field])
    }

    const where = and(eq(driverSettings.kind, kind), eq(driverSettings.driver, id))
    await ctx.db.insert(driverSettings).values({ kind, driver: id, settings: {} }).onConflictDoNothing()
    const [current] = await ctx.db.select().from(driverSettings).where(where).for('update')
    if (!current) throw new Error('driver settings row vanished')

    const { values: stored, unreadable } = await readSecrets(ctx.db, driver, getSecretBox())
    const isStored = (field: string) => field in stored

    const merged = mergePatch(current.settings, patch) as Record<string, unknown>
    // One that is switched off may lose a key that it needs: otherwise a stored key could never be taken away.
    const isRemoved = (field: string) => secretFields.includes(field) && patch[field] === null && !(enabled ?? current.enabled)
    const problems = driver.settings.safeParse(merged).error?.issues
      .filter(issue => !isRemoved(String(issue.path[0])))
      // Nor may one that cannot be read keep the owner from switching off, or from changing something else meanwhile.
      .filter(issue => (enabled ?? current.enabled) || !unreadable.includes(String(issue.path[0])) || String(issue.path[0]) in patch)
      // A stored secret is not in `merged`, and must not be reported as missing.
      .filter(issue => !(typeof issue.path[0] === 'string' && !(issue.path[0] in patch) && isStored(issue.path[0]))) ?? []
    if (problems.length) {
      throw new OperationError('invalid_input', `Settings for ${kind}/${id} are not valid`, {
        issues: publicIssues({ issues: problems } as z.core.$ZodError),
      })
    }

    // The stored secrets were meant for the old address. Also while switched off, and for the way back to the default: both would
    // otherwise be a step towards sending them where the owner never entered them for.
    const isMoved = destinationFieldNames(driver).some(field => JSON.stringify(merged[field] ?? null) !== JSON.stringify(current.settings[field] ?? null))
    const kept = [...Object.keys(stored), ...unreadable].filter(field => typeof patch[field] !== 'string' && patch[field] !== null)
    if (isMoved && kept.length) {
      throw new OperationError('invalid_input', `The new address would get the stored ${kept.join(', ')}. Enter it again in the same change.`, {
        issues: publicIssues({
          issues: kept.map(field => ({ code: 'custom', path: [field], message: 'Has to be entered again for another address', params: { reason: 'secret_needed_again' } })),
        } as unknown as z.core.$ZodError),
      })
    }

    const changedSecrets: string[] = []
    for (const field of secretFields) {
      if (!(field in patch)) continue
      const name = secretName(driver, field)
      const value = merged[field]
      if (typeof value === 'string') {
        const ciphertext = getSecretBox().seal(name, value)
        await ctx.db.insert(secrets).values({ name, ciphertext })
          .onConflictDoUpdate({ target: secrets.name, set: { ciphertext, updatedAt: ctx.now } })
      }
      else {
        await ctx.db.delete(secrets).where(eq(secrets.name, name))
      }
      changedSecrets.push(field)
    }

    const settings = Object.fromEntries(Object.entries(merged).filter(([key]) => !secretFields.includes(key)))
    const next = { enabled: enabled ?? current.enabled, settings }
    const runtime = getDriverRuntime()
    if (next.enabled && !runtime.testDrivers && isTestDriver(driver, settings, runtime)) {
      throw new OperationError('invalid_input', `With these settings ${kind}/${id} moves no real money. To use it on this server, whoever runs it has to set HOJREH_TEST_PAYMENTS=true.`, { reason: 'test_only' })
    }
    await ctx.db.update(driverSettings).set({ ...next, updatedAt: ctx.now }).where(where)
    ctx.audit({
      target: `driver/${kind}/${id}`,
      before: { enabled: current.enabled, settings: current.settings },
      after: { ...next, changedFields: changedSecrets },
    })
    return { ...next, test: isTestDriver(driver, settings, runtime) }
  },
})

export const driverOperations = [listDrivers, configureDriver] as const
