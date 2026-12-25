import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { isSecretField, isSecretsDestination } from '../../shared/private-fields'
import type { Database, Transaction } from '../db/client'
import { driverSettings, secrets } from '../db/schema'
import type { SecretBox } from '../security/secret-box'
import { telegram } from './messaging/telegram'
import { cashOnDelivery } from './payment/cash-on-delivery'
import { manualTransfer } from './payment/manual-transfer'
import { testPayment } from './payment/test'
import { zarinpal } from './payment/zarinpal'
import { localStorage } from './storage/local'
import type { DriverDefinition, DriverKind, DriverKinds, DriverRuntime } from './types'

/** Every driver in this build. To add one, write its folder and list it here. */
// Definitions differ in their settings type, which only matters inside each one.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const drivers: DriverDefinition<any, any>[] = [localStorage, zarinpal, manualTransfer, cashOnDelivery, testPayment, telegram]

export function findDriver(kind: string, id: string): DriverDefinition | undefined {
  return drivers.find(driver => driver.kind === kind && driver.id === id)
}

export function secretFieldNames(driver: DriverDefinition): string[] {
  return Object.entries(driver.settings.shape).filter(([, field]) => isSecretField(field)).map(([name]) => name)
}

/** The settings that decide which server the secrets go to. */
export function destinationFieldNames(driver: DriverDefinition): string[] {
  return Object.entries(driver.settings.shape).filter(([, field]) => isSecretsDestination(field)).map(([name]) => name)
}

export function secretName(driver: Pick<DriverDefinition, 'kind' | 'id'>, field: string): string {
  return `driver/${driver.kind}/${driver.id}/${field}`
}

/**
 * The stored secrets of a driver. One that cannot be opened counts as not set: HOJREH_SECRET_KEY has changed. It stays in
 * the database, because it can be read again once the old key is back.
 */
export async function readSecrets(db: Database | Transaction, driver: DriverDefinition, box: Pick<SecretBox, 'open'>) {
  const names = new Map(secretFieldNames(driver).map(field => [secretName(driver, field), field]))
  const values: Record<string, string> = {}
  const unreadable: string[] = []
  const rows = names.size ? await db.select().from(secrets).where(inArray(secrets.name, [...names.keys()])) : []
  for (const { name, ciphertext } of rows) {
    const field = names.get(name)!
    try {
      values[field] = box.open(name, ciphertext)
    }
    catch {
      unreadable.push(field)
    }
  }
  return { values, unreadable }
}

/** Whether orders paid this way are no real ones. */
export const isTestDriver = (driver: DriverDefinition, settings: Record<string, unknown>, runtime: DriverRuntime): boolean =>
  driver.testOnly || driver.isTest?.(settings, runtime) || false

/** What the panel's form and MCP show: no values, only the shape. */
export function describeDriver(driver: DriverDefinition) {
  return {
    kind: driver.kind,
    id: driver.id,
    name: driver.name,
    capabilities: driver.capabilities as string[],
    testOnly: driver.testOnly ?? false,
    alwaysOn: driver.alwaysOn ?? false,
    settingsSchema: z.toJSONSchema(driver.settings, { io: 'input' }),
    secretFields: secretFieldNames(driver),
    /** When one of these changes, the stored secrets have to be entered again. */
    destinationFields: destinationFieldNames(driver),
  }
}

/**
 * A configured driver, ready to use, with its secrets decrypted. Null when it is unknown, disabled or
 * not fully configured, which includes a secret that cannot be read any more. A driver that is `alwaysOn` needs no row. Drivers for trying things out are
 * refused unless `runtime.testDrivers` is set, also when they were enabled earlier. `evenDisabled` is for finishing
 * what was started before somebody turned the driver off.
 */
export async function loadDriver<Kind extends DriverKind>(
  db: Database | Transaction,
  kind: Kind,
  id: string,
  options: { secretBox: SecretBox, runtime: DriverRuntime, evenDisabled?: boolean },
): Promise<DriverKinds[Kind]['driver'] | null> {
  const driver = findDriver(kind, id)
  if (!driver || (driver.testOnly && !options.runtime.testDrivers)) return null
  const [row] = await db.select().from(driverSettings)
    .where(and(eq(driverSettings.kind, kind), eq(driverSettings.driver, id)))
  if (!row?.enabled && !(row && options.evenDisabled) && !driver.alwaysOn) return null

  const { values, unreadable } = await readSecrets(db, driver, options.secretBox)
  // Also when the field is optional: without it the driver would quietly do something else.
  if (unreadable.length) return null
  const parsed = driver.settings.safeParse({ ...row?.settings, ...values })
  if (!parsed.success) return null
  if (!options.runtime.testDrivers && isTestDriver(driver, parsed.data, options.runtime)) return null
  return driver.create(parsed.data, options.runtime) as DriverKinds[Kind]['driver']
}
