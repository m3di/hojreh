import { and, eq } from 'drizzle-orm'
import type { PaymentFlow } from '../../../shared/orders'
import type { Translated } from '../../../shared/translated'
import { drivers, isTestDriver, loadDriver } from '../../drivers/registry'
import type { DriverDefinition, PaymentDriver } from '../../drivers/types'
import { driverSettings } from '../../db/schema'
import { getDriverRuntime, getSecretBox } from '../../runtime'
import type { ReviewContext } from '../define'

export interface PaymentMethod {
  id: string
  name: Required<Translated>
  flow: PaymentFlow
  /** Moves no real money, so its orders are marked as tests. */
  test: boolean
  driver: PaymentDriver
}

const load = (ctx: ReviewContext, id: string, evenDisabled = false) =>
  loadDriver(ctx.db, 'payment', id, { secretBox: getSecretBox(), runtime: getDriverRuntime(), evenDisabled })

async function isTestMethod(ctx: ReviewContext, definition: DriverDefinition): Promise<boolean> {
  const [row] = await ctx.db.select({ settings: driverSettings.settings }).from(driverSettings)
    .where(and(eq(driverSettings.kind, 'payment'), eq(driverSettings.driver, definition.id)))
  return isTestDriver(definition, row?.settings ?? {}, getDriverRuntime())
}

/** Ways to pay that are set up and fit this amount, in the order of the registry. Only reads the database: no provider is asked. */
export async function paymentMethods(ctx: ReviewContext, total: number): Promise<PaymentMethod[]> {
  const found: PaymentMethod[] = []
  for (const definition of drivers) {
    const { kind, id, name } = definition
    const driver = kind === 'payment' ? await load(ctx, id) : null
    if (!driver || total > (driver.maxAmount ?? Infinity)) continue
    found.push({ id, name: name as Required<Translated>, flow: driver.flow ?? 'online', test: await isTestMethod(ctx, definition), driver })
  }
  return found
}

/** What a customer has to know to send money, also after the method was turned off. */
export const transferInstructions = async (ctx: ReviewContext, id: string) => (await load(ctx, id, true))?.instructions ?? []
