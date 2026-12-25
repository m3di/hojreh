import { execFileSync, spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setDefaultResultOrder } from 'node:dns'
import { once } from 'node:events'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import pg from 'pg'
import { startPostgres } from './postgres.ts'

/** A shop on this machine whose version can be changed, for `upgrade.ts`. */
export interface Install {
  origin: string
  /** Starts a version and waits until it is ready. Its data stays from the version before. */
  start(version: string): Promise<void>
  stop(): Promise<void>
  /** Starts a version that must not run, and returns what it says before it ends. The shop must be stopped. */
  refused(version: string): string
  /** Changes the database directly, to stand in for a version that does not exist yet. */
  sql(query: string): Promise<void>
  /** What the version that runs, or ran last, has printed since it started. */
  log(): string
  /** What the proxy in front has printed since then. Empty without one. */
  proxyLog(): string
  /** The command `hojreh` of the given version. Reads and writes files instead of the terminal when they are given. */
  hojreh(version: string, args: string[], files?: { input?: string, output?: string }): { code: number, said: string }
  remove(): Promise<void>
}

export const newSecretKey = () => randomBytes(32).toString('base64')

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as AddressInfo
  await new Promise(done => probe.close(done))
  return port
}

function run(command: string, args: string[], options: { cwd: string, env: NodeJS.ProcessEnv, timeout?: number }, files: { input?: string, output?: string }) {
  const [input, output] = [files.input && openSync(files.input, 'r'), files.output && openSync(files.output, 'w')]
  try {
    const result = spawnSync(command, args, { ...options, stdio: [input || 'ignore', output || 'pipe', 'pipe'], encoding: 'utf8' })
    if (result.error) throw result.error
    return { code: result.status ?? 1, said: `${result.stdout ?? ''}${result.stderr}` }
  }
  finally {
    for (const file of [input, output]) if (file) closeSync(file)
  }
}

/** Versions are folders with a build (`.output`). The database is the PostgreSQL from npm. */
export async function installBuild(secretKey: string): Promise<Install> {
  const folder = mkdtempSync(join(tmpdir(), 'hojreh-upgrade-'))
  const database = await startPostgres(join(folder, 'postgres'), { keep: false })
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const env = {
    PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: database.url, HOJREH_URL: origin,
    HOJREH_SECRET_KEY: secretKey, HOJREH_DATA_DIR: join(folder, 'data'), HOJREH_UPDATE_CHECK: 'false',
  }
  const file = (version: string, path: string) => resolve(version, '.output/server', path)
  let server: ChildProcess | undefined
  let log = ''

  async function stop() {
    if (!server || server.exitCode !== null) return
    const closed = once(server, 'exit')
    server.kill('SIGTERM')
    await closed
  }
  return {
    origin, stop, log: () => log, proxyLog: () => '',
    async start(version) {
      await stop()
      log = ''
      const child = server = spawn(process.execPath, [file(version, 'index.mjs')], { cwd: folder, env })
      for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => log += chunk)
      for (let attempt = 0; attempt < 600; attempt++) {
        if (child.exitCode !== null) break
        if ((await fetch(`${origin}/api/ready`).catch(() => null))?.ok) return
        await setTimeout(100)
      }
      throw new Error(`${version} did not get ready:\n${log}`)
    },
    refused(version) {
      const { code, said } = run(process.execPath, [file(version, 'index.mjs')], { cwd: folder, env, timeout: 30_000 }, {})
      if (code !== 1) throw new Error(`${version} should have ended:\n${said}`)
      return said
    },
    async sql(query) {
      const client = new pg.Client({ connectionString: database.url })
      await client.connect()
      await client.query(query).finally(() => client.end())
    },
    hojreh: (version, args, files = {}) => run(process.execPath, [file(version, 'backup/command.ts'), ...args], { cwd: folder, env }, files),
    async remove() {
      await stop()
      await database.stop()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/**
 * Publishes Caddy's ports on 127.0.0.1 only. The machines of GitHub may have a proxy of their own on 127.0.0.2:443, and then nothing
 * else can have port 443 on all addresses. Compose reads this file by itself beside the unchanged `compose.yaml`, also beside that
 * of an earlier release. `!override` replaces the list instead of adding to it, and needs Docker Compose 2.24.4 or newer.
 */
const LOCAL_PORTS = `services:
  caddy:
    ports: !override
      - "127.0.0.1:80:80"
      - "127.0.0.1:443:443"
      - "127.0.0.1:443:443/udp"
`

/** What a server has: the `compose.yaml` as it was released. Only the addresses of the ports are different. */
export function writeCompose(folder: string, compose: string) {
  copyFileSync(compose, join(folder, 'compose.yaml'))
  writeFileSync(join(folder, 'compose.override.yaml'), LOCAL_PORTS)
}

/**
 * Versions are images that Docker has already. Uses a real `compose.yaml` with Caddy: this one, or that of an earlier
 * release, because an upgrade does not replace the file on a server. Caddy's own authority signs the
 * certificate for `localhost`. Needs the ports 80, 443 and 3000 of 127.0.0.1, so only one of these runs at a time.
 */
export async function installImage(secretKey: string, compose = resolve(import.meta.dirname, '../compose.yaml')): Promise<Install> {
  const folder = mkdtempSync(join(tmpdir(), 'hojreh-upgrade-'))
  writeCompose(folder, compose)
  // Often ::1 first, where nothing listens now. Node then goes on to 127.0.0.1, but this way it never meets another program there.
  setDefaultResultOrder('ipv4first')
  const origin = 'https://localhost'
  const password = randomBytes(24).toString('hex')
  const docker = (args: string[], files = {}) => run('docker', ['compose', ...args], { cwd: folder, env: process.env }, files)
  /** As a person would do it: the version is a line in `.env`. */
  function choose(image: string) {
    const [, name, tag] = /^(.+):([^:/]+)$/.exec(image) ?? []
    if (!name) throw new Error(`${image} needs a tag`)
    writeFileSync(join(folder, '.env'), [
      `HOJREH_IMAGE=${name}`, `HOJREH_VERSION=${tag}`, `HOJREH_URL=${origin}`, `POSTGRES_PASSWORD=${password}`,
      `HOJREH_SECRET_KEY=${secretKey}`, 'COMPOSE_PROFILES=https', 'HOJREH_TRUST_PROXY=true', 'HOJREH_UPDATE_CHECK=false', '',
    ].join('\n'), { mode: 0o600 })
  }
  let startedAt = ''
  const logOf = (service: string) => docker(['logs', '--no-color', '--no-log-prefix', '--since', startedAt, service]).said
  return {
    origin, log: () => logOf('app'), proxyLog: () => logOf('caddy'),
    async start(image) {
      choose(image)
      startedAt = new Date().toISOString()
      const { code, said } = docker(['up', '--detach', '--wait', '--wait-timeout', '180'])
      if (code) throw new Error(`${image} did not get ready:\n${said}\n${docker(['logs', '--no-color', '--tail', '100']).said}`)
      // This process stood still while Docker worked. Give it a moment to notice which connections closed, or the next
      // request may go into one of them. Requests are not retried, since that could hide a fault of the shop.
      await setTimeout(100)
    },
    async stop() {
      const { code, said } = docker(['stop'])
      if (code) throw new Error(said)
    },
    refused(image) {
      choose(image)
      const { code, said } = docker(['run', '--rm', '--no-TTY', 'app'])
      if (code !== 1) throw new Error(`${image} should have ended:\n${said}`)
      return said
    },
    async sql(query) {
      const { code, said } = docker(['up', '--detach', '--wait', 'db'])
      if (code) throw new Error(said)
      const answer = docker(['exec', '--no-TTY', 'db', 'psql', '--username=hojreh', '--set=ON_ERROR_STOP=1', `--command=${query}`])
      if (answer.code) throw new Error(answer.said)
    },
    hojreh(image, args, files = {}) {
      choose(image)
      // A new container beside the shop, or while it is stopped. Starts the database when that is needed.
      return docker(['run', '--rm', '--no-TTY', 'app', 'hojreh', ...args], files)
    },
    async remove() {
      // The one that was only made to be refused is removed early, and again with the others at the end.
      if (!existsSync(folder)) return
      docker(['down', '--volumes', '--remove-orphans'])
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** The build of this folder, and one of an earlier commit made with the packages that are installed here. */
export function buildCommit(commit: string, folder: string): string {
  const root = resolve(import.meta.dirname, '..')
  mkdirSync(folder, { recursive: true })
  const archive = execFileSync('git', ['archive', commit], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
  execFileSync('tar', ['--extract', '--file=-', `--directory=${folder}`], { input: archive })
  execFileSync('cp', ['--archive', join(root, 'node_modules'), folder])
  const { code, said } = run('npx', ['nuxt', 'build'], { cwd: folder, env: process.env }, {})
  if (code) throw new Error(`${commit} could not be built:\n${said}`)
  return folder
}
