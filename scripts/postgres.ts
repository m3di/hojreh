import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'

/** PostgreSQL for development and tests, from npm: no Docker and nothing to install. Not for production. */
export interface LocalPostgres {
  url: string
  stop(): Promise<void>
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise(resolve => server.close(resolve))
  return port
}

/** Starts PostgreSQL with its files in `folder`, or joins the one already running there. */
export async function startPostgres(folder: string, options: { keep: boolean }): Promise<LocalPostgres> {
  mkdirSync(folder, { recursive: true })
  const databaseDir = join(folder, 'cluster')
  const passwordFile = join(folder, 'password')
  const isNew = !existsSync(join(databaseDir, 'PG_VERSION'))
  if (isNew) {
    rmSync(databaseDir, { recursive: true, force: true })
    writeFileSync(passwordFile, randomBytes(18).toString('hex'), { mode: 0o600 })
  }
  const password = readFileSync(passwordFile, 'utf8')
  const urlFor = (port: number | string) => `postgres://postgres:${password}@127.0.0.1:${port}/postgres`

  if (!isNew) {
    const running = await runningPort(databaseDir, urlFor)
    if (running) return { url: urlFor(running), stop: async () => {} }
  }

  const port = await freePort()
  const log: string[] = []
  const server = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'postgres',
    password,
    persistent: options.keep,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    // The default socket folder is not writable everywhere; TCP on loopback is enough.
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories='],
    onLog: message => void log.push(String(message)),
    onError: message => void log.push(String(message)),
  })
  try {
    if (isNew) await server.initialise()
    await server.start()
  }
  catch (error) {
    throw new Error(`PostgreSQL did not start:\n${log.slice(-20).join('')}`, { cause: error })
  }
  return { url: urlFor(port), stop: () => server.stop() }
}

/** The port in PostgreSQL's own pid file, if something still answers there with our password. */
async function runningPort(databaseDir: string, urlFor: (port: string) => string): Promise<string | null> {
  const pidFile = join(databaseDir, 'postmaster.pid')
  if (!existsSync(pidFile)) return null
  const port = readFileSync(pidFile, 'utf8').split('\n')[3]?.trim()
  if (!port) return null
  const client = new pg.Client({ connectionString: urlFor(port), connectionTimeoutMillis: 2000 })
  try {
    await client.connect()
    await client.end()
    return port
  }
  catch {
    return null
  }
}
