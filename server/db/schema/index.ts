/**
 * Typed view of the tables, one file per area. The SQL in `migrations/` is the source of truth;
 * `tests/server/migrate.test.ts` fails when the two differ.
 */
export * from './core'
export * from './theme'
export * from './catalog'
export * from './pages'
export * from './media'
export * from './mcp'
export * from './orders'
export * from './payments'
export * from './jobs'
export * from './alerts'
