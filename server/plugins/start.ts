import { announceSetup } from '../auth/services'
import type { Migration } from '../db/migrate'
import { startCleanup } from '../cleanup'
import { getDb, startServices, stopServices } from '../runtime'
import { trackStartup } from '../startup'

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

export default defineNitroPlugin((nitro) => {
  let stopCleanup = () => {}
  const work = (async () => {
    await startServices(process.env, { dev: import.meta.dev, migrations: await bundledMigrations() })
    await announceSetup()
    stopCleanup = startCleanup(getDb())
  })()
  trackStartup(work)
  work.catch((error: Error) => {
    console.error(`[start] ${error.message}`)
    // A shop that cannot migrate must not serve. In development the next save restarts it.
    if (!import.meta.dev) process.exit(1)
  })
  nitro.hooks.hook('close', async () => {
    stopCleanup()
    await stopServices()
  })
})
