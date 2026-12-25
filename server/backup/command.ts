import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import pg from 'pg'
import { loadConfig } from '../config.ts'
import { createBackup, describeCurrent, exportBackup, importBackup, listBackups, pruneBackups, restoreBackup } from './backup.ts'

/** The command `hojreh` of the container image. It runs beside the server, or without it while the shop is stopped. */
const HELP = `Usage: hojreh <command>

  backup                Save the database and the uploads. Works while the shop runs.
  backups               List what was saved.
  export [name]         Write a backup, or the newest one, as a tar file: hojreh export > shop.tar
  restore <name | ->    Put a backup in place, or a tar file from the input. Stop the shop first.
      --replace         Replace the shop that is there. It is backed up before.
      --other-key       The old HOJREH_SECRET_KEY is lost: stored secrets have to be entered again.
      --without-backup  Do not back up what is replaced, because it cannot be read any more.
      --despite-damage  Restore the rest of a backup in which stored files are damaged.
`

const { values, positionals: [command, name, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    'replace': { type: 'boolean', default: false },
    'other-key': { type: 'boolean', default: false },
    'without-backup': { type: 'boolean', default: false },
    'despite-damage': { type: 'boolean', default: false },
    'help': { type: 'boolean', short: 'h', default: false },
  },
})

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

async function main(): Promise<void> {
  if (values.help || !command) return void console.info(HELP)
  const config = loadConfig(process.env, { dev: false })
  // Written beside the server by the build.
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 10_000 })
  pool.on('error', () => {})
  try {
    if (command === 'backup' && !name) {
      const backup = await createBackup(config, pool, await describeCurrent(pool, 'manual'))
      await pruneBackups(config, 'manual', config.backupsKept, [backup.name])
      console.info(`Saved ${backup.name}: database ${megabytes(backup.database.bytes)}, ${backup.uploads.files} files with ${megabytes(backup.uploads.bytes)}`)
    }
    else if (command === 'backups' && !name) {
      const backups = await listBackups(config)
      for (const backup of backups) {
        const versions = `version ${backup.version ?? 'unknown'}${backup.toVersion ? `, before ${backup.toVersion}` : ''}`
        console.info(`${backup.name}  ${versions}, database ${megabytes(backup.database.bytes)}, ${backup.uploads.files} files`)
      }
      if (!backups.length) console.info('There are no backups yet. Make one with: hojreh backup')
    }
    else if (command === 'export' && !rest.length) {
      if (process.stdout.isTTY) throw new Error('Send the backup to a file: hojreh export > shop.tar')
      const chosen = name ?? (await listBackups(config))[0]?.name
      if (!chosen) throw new Error('There are no backups yet. Make one with: hojreh backup')
      await exportBackup(config, chosen, process.stdout)
      console.error(`Wrote ${chosen}`)
    }
    else if (command === 'restore' && name && !rest.length) {
      const chosen = name === '-' ? (await importBackup(config, process.stdin)).name : name
      const { restored, before, warnings } = await restoreBackup(config, pool, {
        name: chosen, version, replace: values.replace, otherKey: values['other-key'], withoutBackup: values['without-backup'],
        despiteDamage: values['despite-damage'],
      })
      if (before) console.info(`The shop that was here is saved as ${before.name}, from version ${before.version ?? 'unknown'} to ${before.toVersion ?? 'unknown'}`)
      for (const warning of warnings) console.warn(`Warning: ${warning}.`)
      console.info(`Restored ${restored.name}. Start the shop: docker compose up -d`)
    }
    else {
      console.error(HELP)
      process.exitCode = 2
    }
  }
  finally {
    await pool.end()
  }
}

main().catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})
