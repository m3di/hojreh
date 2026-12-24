// Its declaration of what tests are given.
import type {} from './global'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { inject } from 'vitest'
import { createDatabase } from '../../server/db/client'
import { migrate } from '../../server/db/migrate'
import type { Migration } from '../../server/db/migrate'
import type { Actor } from '../../server/operations/actor'
import { createRunner } from '../../server/operations/runner'

const FOLDER = join(import.meta.dirname, '../../server/db/migrations')

export function allMigrations(): Migration[] {
  return readdirSync(FOLDER).filter(file => file.endsWith('.sql'))
    .map(file => ({ name: file.replace(/\.sql$/, ''), sql: readFileSync(join(FOLDER, file), 'utf8') }))
}

/** A new empty database in the shared test server. */
export async function emptyDatabase() {
  const name = `t_${randomBytes(6).toString('hex')}`
  const url = new URL(inject('postgresUrl'))
  const client = new pg.Client({ connectionString: url.href })
  await client.connect()
  await client.query(`create database ${name}`)
  await client.end()
  url.pathname = `/${name}`
  return createDatabase(url.href)
}

/** A migrated database with a runner, for testing operations. Close `pool` when done. */
export async function testDatabase() {
  const { pool, db } = await emptyDatabase()
  await migrate(pool, allMigrations())
  return { pool, db, run: createRunner(db) }
}

const STAFF_ID = '00000000-0000-4000-8000-000000000001'

export const OWNER: Actor = { type: 'staff', staffId: STAFF_ID, name: 'Owner', role: 'owner' }
export const MANAGER: Actor = { type: 'staff', staffId: STAFF_ID, name: 'Manager', role: 'manager' }
export const EDITOR: Actor = { type: 'staff', staffId: STAFF_ID, name: 'Editor', role: 'editor' }

export function mcpActor(scopes: Extract<Actor, { type: 'mcp' }>['scopes'], role: 'owner' | 'manager' | 'editor' = 'owner'): Actor {
  return { type: 'mcp', connectionId: 'c1', client: 'Test agent', staffId: STAFF_ID, name: 'Owner', role, scopes }
}
