import { spawn } from 'node:child_process'
import { delimiter, resolve } from 'node:path'
import { startPostgres } from './postgres.ts'

/**
 * Runs a command with DATABASE_URL set. Uses yours when you have one, otherwise a local PostgreSQL that
 * keeps its data in `.data/postgres`. Usage: node scripts/with-postgres.ts nuxt dev
 */
const [command, ...args] = process.argv.slice(2)
if (!command) throw new Error('Say which command to run')

const root = resolve(import.meta.dirname, '..')
const database = process.env.DATABASE_URL ? null : await startPostgres(resolve(root, '.data/postgres'), { keep: true })

const child = spawn(command, args, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PATH: [resolve(root, 'node_modules/.bin'), process.env.PATH].join(delimiter),
    DATABASE_URL: process.env.DATABASE_URL ?? database!.url,
  },
})
// Ctrl+C reaches the child too. Stay alive until it is done, then stop the database.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal))
child.on('exit', async (code) => {
  await database?.stop()
  process.exit(code ?? 0)
})
