import { createHash } from 'node:crypto'
import type pg from 'pg'
import { compareVersions } from '../../shared/versions.ts'

export interface Migration {
  /** File name without `.sql`: `YYYYMMDDHHMM_what`. Order is by name. */
  name: string
  sql: string
}

/** What the database knows about the app that uses it. */
export interface Installed {
  /** The version that started last. */
  current: string
  /** The one before that, if there was one. */
  previous: string | null
  /** The oldest version that runs on this database. Null when every one does. */
  oldest: string | null
}

/** Any fixed number: every Hojreh process must use the same one. */
const LOCK_ID = 7203041

const checksumOf = (sql: string) => createHash('sha256').update(sql).digest('hex')

/** A comment before a statement that older versions could not live with: `-- safe since 0.2.0: products.old is unused`. */
export const SAFE_SINCE = /\bsafe since (\d+\.\d+\.\d+):/g

/** The oldest version that runs once these migrations are applied. Null when they take nothing away. */
export function oldestVersion(migrations: Migration[]): string | null {
  return migrations.flatMap(({ sql }) => [...sql.matchAll(SAFE_SINCE)].map(match => match[1]!)).sort(compareVersions).at(-1) ?? null
}

type Queryable = Pick<pg.Pool, 'query'>

/** Null for an empty database, and for one that was last used by a version from before this was kept. */
export async function installedVersion(db: Queryable): Promise<Installed | null> {
  const { rows: [table] } = await db.query<{ exists: boolean }>('select to_regclass(\'public.app_version\') is not null as exists')
  if (!table!.exists) return null
  return (await db.query<Installed>('select current, previous, oldest from app_version')).rows[0] ?? null
}

/** An older app could lose or damage data that a newer one has changed, so it does not start. */
export function requireNewEnough(version: string, installed: Installed | null): void {
  if (!installed?.oldest || compareVersions(version, installed.oldest) >= 0) return
  throw new Error(`Version ${version} is too old for this database, which needs ${installed.oldest} or newer. Nothing was changed. `
    + `Set HOJREH_VERSION in .env to ${installed.current}, which ran last, or to another version from ${installed.oldest}, and run: `
    + 'docker compose up -d --wait')
}

/** What `migrate` would apply. `isNew` when the database holds no shop yet. */
export async function pendingMigrations(pool: pg.Pool, migrations: Migration[]): Promise<{ isNew: boolean, names: string[] }> {
  const { rows: [table] } = await pool.query<{ exists: boolean }>('select to_regclass(\'schema_migrations\') is not null as exists')
  const { rows } = table!.exists ? await pool.query<{ name: string }>('select name from schema_migrations') : { rows: [] }
  const applied = new Set(rows.map(row => row.name))
  return { isNew: !applied.size, names: migrations.map(({ name }) => name).filter(name => !applied.has(name)) }
}

/**
 * Applies the missing migrations in one transaction, under an advisory lock so that processes starting
 * together wait for each other. A failure rolls everything back and is thrown.
 *
 * Migrations that this version does not know are ignored: they come from a newer release that was
 * rolled back. `app_version` tells whether this version can live with them.
 */
export async function migrate(pool: pg.Pool, migrations: Migration[], version = '0.0.0'): Promise<string[]> {
  const client = await pool.connect()
  let failure: Error | undefined
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock($1)', [LOCK_ID])
    await client.query(`create table if not exists schema_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`)
    await client.query(`create table if not exists app_version (
      only_row boolean primary key default true check (only_row), current text not null, previous text, oldest text)`)
    const installed = await installedVersion(client)
    requireNewEnough(version, installed)
    const { rows } = await client.query<{ name: string, checksum: string }>('select name, checksum from schema_migrations')
    const applied = new Map(rows.map(row => [row.name, row.checksum]))

    const added: string[] = []
    for (const { name, sql } of [...migrations].sort((a, b) => a.name < b.name ? -1 : 1)) {
      const checksum = checksumOf(sql)
      const known = applied.get(name)
      if (known === checksum) continue
      if (known) throw new Error(`Migration ${name} was changed after it was applied. Add a new migration instead.`)
      try {
        await client.query(sql)
      }
      catch (error) {
        throw new Error(`Migration ${name} failed: ${(error as Error).message}`, { cause: error })
      }
      await client.query('insert into schema_migrations (name, checksum) values ($1, $2)', [name, checksum])
      added.push(name)
    }
    const oldest = [installed?.oldest, oldestVersion(migrations)].filter(each => typeof each === 'string').sort(compareVersions).at(-1) ?? null
    const previous = installed && installed.current !== version ? installed.current : installed?.previous ?? null
    await client.query(`insert into app_version (current, previous, oldest) values ($1, $2, $3)
      on conflict (only_row) do update set current = excluded.current, previous = excluded.previous, oldest = excluded.oldest`, [version, previous, oldest])
    await client.query('commit')
    return added
  }
  catch (error) {
    failure = error as Error
    await client.query('rollback').catch(() => {})
    throw error
  }
  finally {
    client.release(failure)
  }
}
