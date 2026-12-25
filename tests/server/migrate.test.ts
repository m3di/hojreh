import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { is } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDatabase } from '../../server/db/client'
import { installedVersion, migrate } from '../../server/db/migrate'
import * as schema from '../../server/db/schema'
import { allMigrations, emptyDatabase, testDatabase } from '../support/database'

const applied = async (pool: pg.Pool) =>
  (await pool.query('select name from schema_migrations order by name')).rows.map(row => row.name)

describe('migrate', () => {
  it('is applied once when several servers start together', async () => {
    const { pool } = await emptyDatabase()
    const others = Array.from({ length: 5 }, () => createDatabase(pool.options.connectionString!))
    const results = await Promise.all([pool, ...others.map(other => other.pool)].map(each => migrate(each, allMigrations())))
    expect(results.filter(names => names.length > 0)).toHaveLength(1)
    expect(await applied(pool)).toEqual(allMigrations().map(item => item.name).sort())
    await Promise.all([pool.end(), ...others.map(other => other.pool.end())])
  })

  it('does nothing the second time', async () => {
    const { pool } = await testDatabase()
    expect(await migrate(pool, allMigrations())).toEqual([])
    await pool.end()
  })

  it('leaves the database untouched when one migration fails', async () => {
    const { pool } = await emptyDatabase()
    const good = { name: '1_good', sql: 'create table kept (id int); insert into kept values (1)' }
    await migrate(pool, [good])
    await expect(migrate(pool, [good, { name: '2_next', sql: 'drop table kept' }, { name: '3_bad', sql: 'select nope' }]))
      .rejects.toThrow('Migration 3_bad failed')
    expect((await pool.query('select id from kept')).rows).toEqual([{ id: 1 }])
    expect(await applied(pool)).toEqual(['1_good'])
    await pool.end()
  })

  it('applies a missing older migration, ignores unknown ones and refuses edited ones', async () => {
    const { pool } = await emptyDatabase()
    const second = { name: '2', sql: 'create table second ()' }
    await migrate(pool, [second])
    expect(await migrate(pool, [{ name: '1', sql: 'create table first ()' }])).toEqual(['1'])
    await expect(migrate(pool, [{ ...second, sql: 'create table other ()' }])).rejects.toThrow('changed after it was applied')
    await pool.end()
  })
})

describe('the version that uses the database', () => {
  const first = { name: '1', sql: 'create table a (old int, new int)' }
  const removes = { name: '2', sql: '-- safe since 0.2.0: a.old is unused\nalter table a drop column old' }

  it('is remembered with the one before it', async () => {
    const { pool } = await emptyDatabase()
    expect(await installedVersion(pool)).toBeNull()
    await migrate(pool, [first], '0.1.0')
    await migrate(pool, [first], '0.1.0')
    expect(await installedVersion(pool)).toEqual({ current: '0.1.0', previous: null, oldest: null })
    await migrate(pool, [first], '0.2.0')
    expect(await installedVersion(pool)).toEqual({ current: '0.2.0', previous: '0.1.0', oldest: null })
    await pool.end()
  })

  it('must not be older than what the newest changes allow, and changes nothing when it is', async () => {
    const { pool } = await emptyDatabase()
    await migrate(pool, [first], '0.1.0')
    await migrate(pool, [first, removes], '0.3.0')
    await expect(migrate(pool, [first, { name: '3', sql: 'create table b ()' }], '0.1.0')).rejects.toThrow(/0\.1\.0 is too old for this database, which needs 0\.2\.0 or newer[\s\S]*HOJREH_VERSION in \.env to 0\.3\.0/)
    expect(await applied(pool)).toEqual(['1', '2'])
    // An allowed older one runs, and does not make the database forget.
    await migrate(pool, [first], '0.2.0')
    expect(await installedVersion(pool)).toEqual({ current: '0.2.0', previous: '0.3.0', oldest: '0.2.0' })
    await pool.end()
  })
})

describe('schema.ts', () => {
  let pool: pg.Pool
  beforeAll(async () => { ({ pool } = await testDatabase()) })
  afterAll(() => pool.end())

  const tables = Object.values(schema).filter(value => is(value, PgTable)).map(table => getTableConfig(table as PgTable))

  it('names every table', async () => {
    const { rows } = await pool.query('select tablename from pg_tables where schemaname = \'public\' and tablename not in (\'schema_migrations\', \'app_version\') order by 1')
    expect(tables.map(table => table.name).sort()).toEqual(rows.map(row => row.tablename))
  })

  it.each(tables.map(table => [table.name, table] as const))('%s matches the migrated table', async (name, table) => {
    const { rows } = await pool.query(`
      select attname as name, format_type(atttypid, atttypmod) as type, attnotnull as required,
        (atthasdef or attidentity <> '') as has_default
      from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attname`, [name])
    const declared = table.columns.map(column => ({
      name: column.name,
      type: column.getSQLType().replace(/\((\d+), (\d+)\)/, '($1,$2)'),
      required: column.notNull || table.primaryKeys.some(key => key.columns.includes(column)),
      has_default: column.hasDefault || !!column.generatedIdentity,
    })).sort((a, b) => a.name < b.name ? -1 : 1)
    expect(declared).toEqual(rows)

    const keys = await pool.query('select count(*)::int as count from pg_constraint where conrelid = $1::regclass and contype = \'f\'', [name])
    expect(table.foreignKeys).toHaveLength(keys.rows[0].count)
  })
})
