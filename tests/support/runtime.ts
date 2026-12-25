import type { Database } from '../../server/db/client'
import { loadDriver } from '../../server/drivers/registry'
import type { DriverKind } from '../../server/drivers/types'
import type { RunOperation } from '../../server/operations/runner'
import { createSecretBox } from '../../server/security/secret-box'

/** Settings of the pretended server. Tests change them, such as to point Zarinpal at a local stand-in. */
export const driverRuntime = { url: 'https://shop.example', uploadsDir: '/tmp', testDrivers: false, zarinpalUrl: '', telegramUrl: undefined as string | undefined }
export const secretBox = createSecretBox(Buffer.alloc(32, 7))

export const services: { db?: Database, run?: RunOperation } = {}

/** Stands in for the running server: `vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)` */
export const runtime = {
  getConfig: () => ({ url: driverRuntime.url, uploadsDir: driverRuntime.uploadsDir }),
  getSecretBox: () => secretBox,
  getDriverRuntime: () => driverRuntime,
  // Only for what works outside a transaction. A test that needs them sets them, as `testShop()` does.
  getDb: () => services.db!,
  runOperation: ((...args) => services.run!(...args)) as RunOperation,
  getDriver: <Kind extends DriverKind>(kind: Kind, id: string, options?: { evenDisabled?: boolean }) =>
    loadDriver(services.db!, kind, id, { secretBox, runtime: driverRuntime, ...options }),
}
