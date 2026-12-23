import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema'

export function createDatabase(connectionString: string, options: { max?: number } = {}) {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10, connectionTimeoutMillis: 5000 })
  // A dropped idle connection is replaced on next use; without a listener it would end the process.
  pool.on('error', error => console.error(`[db] idle connection lost: ${error.message}`))
  return { pool, db: drizzle(pool, { schema }) }
}

export type Database = ReturnType<typeof createDatabase>['db']
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
