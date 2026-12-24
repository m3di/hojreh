import type pg from 'pg'
import type { Config } from '../config.ts'
import { installedVersion, oldestVersion, pendingMigrations, requireNewEnough } from '../db/migrate.ts'
import type { Migration } from '../db/migrate.ts'
import { compareVersions } from '../../shared/versions.ts'
import { createBackup, KEPT_AUTOMATIC, listBackups, markFinished, pruneBackups, removeBackup } from './backup.ts'

export interface UpgradeBackup {
  /** The database was changed: older automatic backups may go. */
  finished(): Promise<void>
  /** Nothing was changed, so this backup is of no use. A server that starts again and again would fill the disk. */
  failed(): Promise<void>
}

/** What to do when a new version does not start. The old container is gone by then, but its data is as it was. */
export const goBack = (before: string | null) => 'Nothing was changed, but the shop is not running. To go back to the version before, '
  + `${before ? `set HOJREH_VERSION=${before}` : 'set HOJREH_VERSION to its full number'} in .env and run: docker compose up -d --wait`

/**
 * Backs up a shop whose database is about to change. Without a backup the new version does not start, and the data is
 * untouched. Older automatic backups go only once the change is saved.
 */
export async function backupBeforeUpgrade(pool: pg.Pool, config: Config, { version, migrations }: { version: string, migrations: Migration[] }): Promise<UpgradeBackup> {
  const installed = await installedVersion(pool)
  requireNewEnough(version, installed)
  const { isNew, names } = await pendingMigrations(pool, migrations)
  const prune = async () => {
    await markFinished(config)
    await pruneBackups(config, 'upgrade', KEPT_AUTOMATIC)
  }
  // With nothing to change, a backup left by a crash belongs to a change that was saved.
  if (isNew || !names.length || !config.backupBeforeUpgrade) return { finished: prune, failed: async () => {} }

  const before = installed?.current ?? null
  const attempts = (await listBackups(config)).filter(({ unfinished }) => unfinished)
  const backup = await createBackup(config, pool, { kind: 'upgrade', version: before, toVersion: version, unfinished: true, oldest: installed?.oldest ?? null }).catch((error: Error) => {
    throw new Error(`The database must be backed up before version ${version} changes it, and that failed. ${error.message}\n${goBack(before)}\n`
      + 'To upgrade without this backup, make one of your own first and set HOJREH_BACKUP_BEFORE_UPGRADE=false.', { cause: error })
  })
  // An earlier attempt that was cut off left the same shop behind, only older.
  for (const attempt of attempts) await removeBackup(config, attempt)
  console.info(`[backup] saved the shop as ${backup.name}, from version ${before ?? 'unknown'} to ${version}, before changing the database`)
  const oldest = oldestVersion(migrations)
  if (before && oldest && compareVersions(before, oldest) < 0) {
    console.warn(`[backup] version ${before} will not run on the changed database. Going back to it needs this backup.`)
  }
  return {
    finished: prune,
    async failed() {
      // A connection lost during COMMIT leaves it open whether the change was saved. The backup stays then.
      const after = await pendingMigrations(pool, migrations).catch(() => null)
      if (after?.names.length === names.length) await removeBackup(config, backup)
    },
  }
}
