import { createHash } from 'node:crypto'
import type pg from 'pg'

export interface Migration {
  /** File name without `.sql`: `YYYYMMDDHHMM_what`. Order is by name. */
  name: string
  sql: string
}

/** Any fixed number: every Hojreh process must use the same one. */
const LOCK_ID = 7203041

/**
 * Applies the missing migrations in one transaction, under an advisory lock so that processes starting
 * together wait for each other. A failure rolls everything back and is thrown.
 *
 * Migrations that this version does not know are ignored: they come from a newer release that was
 * rolled back, and releases only add to the schema.
 */
export async function migrate(pool: pg.Pool, migrations: Migration[]): Promise<string[]> {
  const client = await pool.connect()
  let failure: Error | undefined
  try {
    await client.query('begin')
    await client.query('select pg_advisory_xact_lock($1)', [LOCK_ID])
    await client.query(`create table if not exists schema_migrations (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`)
    const { rows } = await client.query<{ name: string, checksum: string }>('select name, checksum from schema_migrations')
    const applied = new Map(rows.map(row => [row.name, row.checksum]))

    const added: string[] = []
    for (const { name, sql } of [...migrations].sort((a, b) => a.name < b.name ? -1 : 1)) {
      const checksum = createHash('sha256').update(sql).digest('hex')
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
