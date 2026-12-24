import type pg from 'pg'
import { configWarnings, loadConfig } from './config'
import type { Config } from './config'
import { createDatabase } from './db/client'
import type { Database } from './db/client'
import { migrate } from './db/migrate'
import type { Migration } from './db/migrate'
import { loadDriver } from './drivers/registry'
import type { DriverKind, DriverRuntime } from './drivers/types'
import { createRunner } from './operations/runner'
import type { RunOperation } from './operations/runner'
import { createSecretBox } from './security/secret-box'
import type { SecretBox } from './security/secret-box'

/** The one set of services of a running server. Tests build their own from the `create…` functions. */
interface Services {
  config: Config
  pool: pg.Pool
  db: Database
  secretBox: SecretBox
  run: RunOperation
}

let services: Services | undefined

function current(): Services {
  if (!services) throw new Error('The server has not started yet')
  return services
}

export const getConfig = () => current().config
export const getDb = () => current().db
export const getPool = () => current().pool
export const getSecretBox = () => current().secretBox

/** Runs an operation on the server's database. This is what routes, MCP tools and jobs call. */
export const runOperation: RunOperation = (operation, input, actor) => current().run(operation, input, actor)

/** A configured driver, or null when it is unknown, disabled or incomplete. */
export function getDriver<Kind extends DriverKind>(kind: Kind, id: string, options: { evenDisabled?: boolean } = {}) {
  const { db, secretBox } = current()
  return loadDriver(db, kind, id, { secretBox, runtime: getDriverRuntime(), ...options })
}

export function getDriverRuntime(): DriverRuntime {
  const { url, uploadsDir, testPayments, zarinpalUrl } = getConfig()
  return { url, uploadsDir, testDrivers: testPayments, zarinpalUrl }
}

export async function startServices(env: Record<string, string | undefined>, options: {
  dev: boolean
  migrations: Migration[]
}): Promise<void> {
  const config = loadConfig(env, options)
  for (const warning of configWarnings(config)) console.warn(`[config] ${warning}`)
  const { pool, db } = createDatabase(config.databaseUrl)
  try {
    await waitForDatabase(pool)
    const applied = await migrate(pool, options.migrations)
    if (applied.length) console.info(`[db] applied ${applied.join(', ')}`)
  }
  catch (error) {
    await pool.end()
    throw error
  }
  services = { config, pool, db, secretBox: createSecretBox(config.secretKey), run: createRunner(db) }
}

export async function stopServices(): Promise<void> {
  const pool = services?.pool
  services = undefined
  await pool?.end()
}

/** After a reboot the app can be up before PostgreSQL. Wrong passwords and names fail at once. */
async function waitForDatabase(pool: pg.Pool, seconds = 30): Promise<void> {
  const deadline = Date.now() + seconds * 1000
  for (;;) {
    try {
      await pool.query('select 1')
      return
    }
    catch (error) {
      const { code, message } = error as Error & { code?: string }
      const starting = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', '57P03'].includes(code ?? '')
      if (!starting || Date.now() > deadline) throw new Error(`Cannot connect to the database: ${code ?? ''} ${message}`, { cause: error })
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
}
