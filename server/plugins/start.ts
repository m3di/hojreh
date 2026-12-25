import type { AlertServices } from '../alerts/channel'
import { announceSetup } from '../auth/services'
import type { Migration } from '../db/migrate'
import { startCleanup } from '../cleanup'
import { enqueue } from '../jobs/queue'
import { startWorker } from '../jobs/worker'
import { jobHandler } from '../jobs/handler'
import { paymentServices } from '../storefront-visitor'
import { removeUnfinishedFiles } from '../drivers/storage/local'
import { requireImageSupport } from '../operations/media/sharp'
import { getConfig, getDb, getDriver, runOperation, startServices, stopServices } from '../runtime'
import { trackStartup } from '../startup'
import { startUpdateCheck } from '../updates'

/** The SQL files are bundled with the server as Nitro assets (see `nuxt.config.ts`). */
async function bundledMigrations(): Promise<Migration[]> {
  const files = useStorage('assets:migrations')
  const names = (await files.getKeys()).filter(name => name.endsWith('.sql'))
  if (!names.length) throw new Error('No migrations are bundled with this build')
  return Promise.all(names.map(async name => ({
    name: name.replace(/\.sql$/, ''),
    sql: String(await files.getItemRaw(name)),
  })))
}

const alertServices = (): AlertServices => ({ db: getDb(), run: runOperation, url: getConfig().url, driver: id => getDriver('messaging', id) })

export default defineNitroPlugin((nitro) => {
  let stopCleanup = () => {}
  let stopWorker = async () => {}
  let stopUpdateCheck = () => {}
  const startedAt = new Date()
  const work = (async () => {
    await requireImageSupport()
    const { version } = useRuntimeConfig().public
    await startServices(process.env, { dev: import.meta.dev, version, migrations: await bundledMigrations() })
    await announceSetup()
    stopCleanup = startCleanup(getDb())
    await enqueue(getDb(), 'baskets.clean', 'hourly', {}, new Date())
    await enqueue(getDb(), 'payments.reconcile', 'daily', {}, new Date(Date.now() + 5 * 60 * 1000))
    stopWorker = startWorker(getDb(), jobHandler(paymentServices(), alertServices()))
    stopUpdateCheck = startUpdateCheck({ version, enabled: getConfig().updateCheck, dataDir: getConfig().dataDir })
    // Not worth stopping a shop for, and nothing waits for it.
    void removeUnfinishedFiles(getConfig().uploadsDir, startedAt)
      .catch((error: Error) => console.error(`[start] unfinished uploads were not removed: ${error.message}`))
  })()
  trackStartup(work)
  work.catch((error: Error) => {
    console.error(`[start] ${error.message}`)
    // A shop that cannot migrate must not serve. In development the next save restarts it.
    if (!import.meta.dev) process.exit(1)
  })
  // The hook below only runs once every visitor has got an answer, which can take as long as the whole time for stopping. The worker
  // begins to end at once instead, so that no message and no payment check is cut off. Development restarts by itself.
  if (!import.meta.dev) for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void stopWorker())
  nitro.hooks.hook('close', async () => {
    stopCleanup()
    await stopWorker()
    stopUpdateCheck()
    await stopServices()
  })
})
