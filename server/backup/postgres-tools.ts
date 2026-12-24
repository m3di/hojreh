import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'

/** The connection for PostgreSQL's own programs, in variables: a command line is visible to every process. */
export function toolEnvironment(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl)
  const values = {
    PGHOST: url.searchParams.get('host') ?? decodeURIComponent(url.hostname).replace(/^\[|\]$/g, ''),
    PGPORT: url.port,
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: url.searchParams.get('sslmode') ?? '',
    PGCONNECT_TIMEOUT: '10',
  }
  return { ...process.env, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value)) }
}

/** Waits for the program to end. A failure is thrown with the end of what it said. */
async function finished(name: string, child: ChildProcess): Promise<void> {
  let said = ''
  child.stderr!.on('data', chunk => said = (said + chunk).slice(-1000))
  try {
    const [code, signal] = await once(child, 'close')
    if (code !== 0) throw new Error(`${name} failed (${signal ?? code}): ${said.trim()}`)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    throw new Error(`${name} was not found. The container image has it; elsewhere, install the PostgreSQL 18 client programs.`, { cause: error })
  }
}

/** With `snapshot`, the dump shows the moment of the transaction that exported it. */
export async function dumpDatabase(databaseUrl: string, file: string, snapshot?: string): Promise<void> {
  const args = ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`, ...snapshot ? [`--snapshot=${snapshot}`] : []]
  await finished('pg_dump', spawn('pg_dump', args, { env: toolEnvironment(databaseUrl), stdio: ['ignore', 'ignore', 'pipe'] }))
}

/**
 * Replaces everything in the database with the dump, in one transaction: after any failure the database is as it was.
 * `commit` is sent only once `pg_restore` has read the whole dump without a problem.
 */
export async function restoreDatabase(databaseUrl: string, file: string): Promise<void> {
  const reader = spawn('pg_restore', ['--no-owner', '--no-privileges', '--file=-', file], { stdio: ['ignore', 'pipe', 'pipe'] })
  // Terse, because the details of an error can hold customers' data.
  const writer = spawn('psql', ['--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1', '--set=VERBOSITY=terse', '--set=SHOW_CONTEXT=never'], {
    env: toolEnvironment(databaseUrl), stdio: ['pipe', 'ignore', 'pipe'],
  })
  // It may stop reading at an error, which `written` reports.
  writer.stdin.on('error', () => {})
  const read = finished('pg_restore', reader)
  const written = finished('psql', writer)
  writer.stdin.write('begin;\ndrop schema public cascade;\ncreate schema public authorization pg_database_owner;\n')
  reader.stdout.pipe(writer.stdin, { end: false })
  const complete = read.then(() => void writer.stdin.end('\ncommit;\n'), (error) => {
    writer.kill('SIGKILL')
    throw error
  })
  const problems = (await Promise.allSettled([
    written.catch((error) => {
      reader.kill('SIGKILL')
      throw error
    }),
    complete,
  ])).filter(result => result.status === 'rejected').map(result => result.reason as Error)
  // Whichever stopped first took the other one with it.
  const cause = problems.find(error => !error.message.includes('SIGKILL') && !error.message.includes('SIGPIPE')) ?? problems[0]
  if (cause) throw cause
}
