import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { isSecretField } from '../../shared/private-fields'
import type { Database, Transaction } from '../db/client'
import { driverSettings, secrets } from '../db/schema'
import type { SecretBox } from '../security/secret-box'
import { testPayment } from './payment/test'
import { localStorage } from './storage/local'
import type { DriverDefinition, DriverKind, DriverKinds, DriverRuntime } from './types'

/** Every driver in this build. To add one, write its folder and list it here. */
// Definitions differ in their settings type, which only matters inside each one.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const drivers: DriverDefinition<any, any>[] = [localStorage, testPayment]

export function findDriver(kind: string, id: string): DriverDefinition | undefined {
  return drivers.find(driver => driver.kind === kind && driver.id === id)
}

export function secretFieldNames(driver: DriverDefinition): string[] {
  return Object.entries(driver.settings.shape).filter(([, field]) => isSecretField(field)).map(([name]) => name)
}

export function secretName(driver: Pick<DriverDefinition, 'kind' | 'id'>, field: string): string {
  return `driver/${driver.kind}/${driver.id}/${field}`
}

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
  }
}

/**
 * A configured driver, ready to use, with its secrets decrypted. Null when it is unknown, disabled or
 * not fully configured. A driver that is `alwaysOn` needs no row.
 */
export async function loadDriver<Kind extends DriverKind>(
  db: Database | Transaction,
  kind: Kind,
  id: string,
  options: { secretBox: SecretBox, runtime: DriverRuntime },
): Promise<DriverKinds[Kind]['driver'] | null> {
  const driver = findDriver(kind, id)
  if (!driver) return null
  const [row] = await db.select().from(driverSettings)
    .where(and(eq(driverSettings.kind, kind), eq(driverSettings.driver, id)))
  if (!row?.enabled && !driver.alwaysOn) return null

  const values: Record<string, unknown> = { ...row?.settings }
  const names = new Map(secretFieldNames(driver).map(field => [secretName(driver, field), field]))
  if (names.size) {
    const rows = await db.select().from(secrets).where(inArray(secrets.name, [...names.keys()]))
    for (const { name, ciphertext } of rows) values[names.get(name)!] = options.secretBox.open(name, ciphertext)
  }
  const parsed = driver.settings.safeParse(values)
  if (!parsed.success) return null
  return driver.create(parsed.data, options.runtime) as DriverKinds[Kind]['driver']
}
