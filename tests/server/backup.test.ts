import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import type pg from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackup, describeCurrent, exportBackup, importBackup, listBackups, pruneBackups, restoreBackup } from '../../server/backup/backup'
import type { RestoreOptions } from '../../server/backup/backup'
import { backupBeforeUpgrade } from '../../server/backup/before-upgrade'
import { dumpDatabase, restoreDatabase, toolEnvironment } from '../../server/backup/postgres-tools'
import { loadConfig } from '../../server/config'
import type { Config } from '../../server/config'
import { createDatabase } from '../../server/db/client'
import { migrate } from '../../server/db/migrate'
import { emptyDatabase } from '../support/database'

const disk = vi.hoisted(() => ({ isFull: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, statfs: async (path: string) => disk.isFull ? { bavail: 100, bsize: 1024 * 1024 } : real.statfs(path) }
})

// CI has PostgreSQL 18's programs, so nothing is left out there.
const hasTools = Boolean(process.env.CI) || / 1[89]\./.test(spawnSync('pg_dump', ['--version'], { encoding: 'utf8' }).stdout ?? '')

interface Server { config: Config, pool: pg.Pool }
const servers: Server[] = []

async function newServer(key = 1): Promise<Server> {
  const { pool } = await emptyDatabase()
  const config = loadConfig({
    DATABASE_URL: pool.options.connectionString, HOJREH_URL: 'https://shop.example', HOJREH_SECRET_KEY: Buffer.alloc(32, key).toString('base64'),
    HOJREH_DATA_DIR: mkdtempSync(join(tmpdir(), 'hojreh-backup-')), HOJREH_BACKUPS_KEPT: '2',
  }, { dev: false })
  mkdirSync(join(config.uploadsDir, 'images'), { recursive: true })
  servers.push({ config, pool })
  return { config, pool }
}

const store = ({ config }: Server, name: string) => writeFileSync(join(config.uploadsDir, 'images', name), `content of ${name}`)
const stored = ({ config }: Server) => readdirSync(join(config.uploadsDir, 'images')).sort()
const words = async ({ pool }: Server) => (await pool.query('select word from words order by word')).rows.map(row => row.word)
/** As the command does it. */
const save = async ({ config, pool }: Server) => {
  const backup = await createBackup(config, pool, await describeCurrent(pool, 'manual'))
  await pruneBackups(config, 'manual', config.backupsKept, [backup.name])
  return backup
}
/** The command has one connection of its own; the pool of a test may have more, so they are closed first. */
const restore = async ({ config }: Server, name: string, options: Partial<RestoreOptions> = {}) => {
  const { pool } = createDatabase(config.databaseUrl, { max: 1 })
  try { return await restoreBackup(config, pool, { name, version: '0.1.0', replace: false, otherKey: false, withoutBackup: false, despiteDamage: false, ...options }) }
  finally { await pool.end() }
}
const closeConnections = async (server: Server) => {
  await server.pool.end()
  server.pool = createDatabase(server.config.databaseUrl).pool
  servers.find(({ config }) => config === server.config)!.pool = server.pool
}

let shop: Server
beforeEach(async () => {
  shop = await newServer()
  await shop.pool.query('create table words (word text primary key); insert into words values (\'سلام\'), (\'hello\')')
  store(shop, 'one.webp')
})
afterEach(async () => {
  disk.isFull = false
  for (const { config, pool } of servers.splice(0)) {
    await pool.end()
    rmSync(config.dataDir, { recursive: true, force: true })
  }
})

it('gives the connection to the programs in variables', () => {
  expect(toolEnvironment('postgres://me:a%2Fb@[::1]:5433/my%20shop?sslmode=require')).toMatchObject({
    PGHOST: '::1', PGPORT: '5433', PGUSER: 'me', PGPASSWORD: 'a/b', PGDATABASE: 'my shop', PGSSLMODE: 'require',
  })
})

describe.skipIf(!hasTools)('with the programs of PostgreSQL 18', () => {
  it('makes the same shop on another server, from one file', async () => {
    writeFileSync(join(shop.config.uploadsDir, 'images/half.webp.1.tmp'), 'unfinished')
    const { name, uploads } = await save(shop)
    expect(uploads).toMatchObject({ files: 1, bytes: 19 })
    const output = new PassThrough()
    const [tar] = await Promise.all([buffer(output), exportBackup(shop.config, name, output)])

    const other = await newServer()
    expect((await importBackup(other.config, Readable.from([tar]))).name).toBe(name)
    await restore(other, name)
    expect(await words(other)).toEqual(['hello', 'سلام'])
    expect(stored(other)).toEqual(['one.webp'])
    // One more time from there: a restored database can be saved and restored like the first.
    const again = await save(other)
    await other.pool.query('delete from words')
    await closeConnections(other)
    await restore(other, again.name, { replace: true })
    expect(await words(other)).toHaveLength(2)

    await expect(importBackup(other.config, Readable.from([tar.subarray(0, tar.length / 2)]))).rejects.toThrow()
    await expect(importBackup(other.config, Readable.from(['no tar file']))).rejects.toThrow('could not be read')
    expect(readdirSync(join(other.config.dataDir, 'backups')).filter(each => each.startsWith('unfinished'))).toEqual([])
  })

  it('replaces a shop only when asked, saves it before, and brings deleted files back', async () => {
    const { name } = await save(shop)
    await shop.pool.query('create table newer (word text references words); insert into words values (\'later\')')
    rmSync(join(shop.config.uploadsDir, 'images/one.webp'))
    store(shop, 'two.webp')
    await expect(restore(shop, name, { replace: true })).rejects.toThrow('docker compose stop app')
    await closeConnections(shop)
    await expect(restore(shop, name)).rejects.toThrow('--replace')
    const { before } = await restore(shop, name, { replace: true })
    expect(await words(shop)).toEqual(['hello', 'سلام'])
    expect(stored(shop)).toEqual(['one.webp'])
    await closeConnections(shop)
    await restore(shop, before!.name, { replace: true })
    expect(await words(shop)).toContain('later')
    expect(stored(shop)).toEqual(['two.webp'])
  })

  it('refuses another key, a damaged backup and names that lead elsewhere', async () => {
    const { name } = await save(shop)
    const other = await newServer(2)
    const output = new PassThrough()
    await Promise.all([importBackup(other.config, output), exportBackup(shop.config, name, output)])
    await expect(restore(other, name)).rejects.toThrow('HOJREH_SECRET_KEY is not the key')
    await restore(other, name, { otherKey: true })
    expect(await words(other)).toHaveLength(2)
    await expect(restore(shop, '../uploads')).rejects.toThrow('There is no backup')
    truncateSync(join(shop.config.dataDir, 'backups', name, 'database.dump'), 100)
    await expect(restore(shop, name)).rejects.toThrow('damaged')
  })

  it('refuses a backup that names files outside of its folder, or has links in it', async () => {
    const { name } = await save(shop)
    const folder = join(shop.config.dataDir, 'backups', name)
    const [listFile, infoFile] = [join(folder, 'uploads.json'), join(folder, 'backup.json')]
    const [list, info] = [readFileSync(listFile, 'utf8'), JSON.parse(readFileSync(infoFile, 'utf8'))]
    const secret = join(shop.config.dataDir, 'secret.txt')
    writeFileSync(secret, 'x')
    await closeConnections(shop)
    for (const path of ['../../../escaped.txt', '/tmp/escaped.txt', 'images/../../escaped.txt', 'images\\..\\x', '', './x', 'images//x']) {
      const forged = JSON.stringify({ ...JSON.parse(list), [path]: { bytes: 1, modified: 1, sha256: createHash('sha256').update('x').digest('hex') } })
      writeFileSync(listFile, forged)
      writeFileSync(infoFile, JSON.stringify({ ...info, uploads: { ...info.uploads, sha256: createHash('sha256').update(forged).digest('hex') } }))
      await expect(restore(shop, name, { replace: true, despiteDamage: true }), path).rejects.toThrow('outside of its folder')
    }
    writeFileSync(listFile, list)
    writeFileSync(infoFile, JSON.stringify(info))
    symlinkSync(secret, join(folder, 'uploads/images/link.webp'))
    await expect(restore(shop, name, { replace: true })).rejects.toThrow('something else than files')
    rmSync(join(folder, 'uploads/images/link.webp'))
    await restore(shop, name, { replace: true })
  })

  it('leaves the database as it was when a dump cannot be read to its end', async () => {
    const dump = join(shop.config.dataDir, 'large.dump')
    await shop.pool.query('insert into words select md5(n::text) || md5((n + 1)::text) from generate_series(1, 50000) n')
    await dumpDatabase(shop.config.databaseUrl, dump)
    await shop.pool.query('delete from words where word <> \'hello\'')
    await closeConnections(shop)
    truncateSync(dump, readFileSync(dump).length - 200_000)
    await expect(restoreDatabase(shop.config.databaseUrl, dump)).rejects.toThrow('pg_restore failed')
    expect(await words(shop)).toEqual(['hello'])
  })

  it('repairs stored files that are damaged, also when their size is the same', async () => {
    store(shop, 'two.webp')
    store(shop, 'three.webp')
    const { name } = await save(shop)
    const file = (each: string) => join(shop.config.uploadsDir, 'images', each)
    // New files under the old names, as a disk that was repaired or a careless copy leaves them.
    for (const [each, content] of [['one.webp', 'CONTENT of one.webp'], ['two.webp', 'short']] as const) {
      rmSync(file(each))
      writeFileSync(file(each), content)
    }
    await closeConnections(shop)
    await restore(shop, name, { replace: true })
    for (const each of ['one.webp', 'two.webp', 'three.webp']) expect(readFileSync(file(each), 'utf8')).toBe(`content of ${each}`)
    expect(stored(shop)).toEqual(['one.webp', 'three.webp', 'two.webp'])
  })

  it('notices a stored file that was damaged inside the backup, and restores the rest only when asked', async () => {
    store(shop, 'two.webp')
    const { name } = await save(shop)
    // In place, so the backup, which shares the file, is damaged too.
    writeFileSync(join(shop.config.uploadsDir, 'images/one.webp'), 'CONTENT of one.webp')
    await shop.pool.query('delete from words')
    await closeConnections(shop)
    await expect(restore(shop, name, { replace: true })).rejects.toThrow(/1 stored files in this backup are damaged or missing, such as images\/one\.webp/)
    const { warnings } = await restore(shop, name, { replace: true, despiteDamage: true })
    expect(warnings).toHaveLength(1)
    expect(await words(shop)).toHaveLength(2)
    expect(stored(shop)).toEqual(['one.webp', 'two.webp'])
  })

  it('keeps a file that the shop deletes while the database is saved', async () => {
    // The dump waits for this table, long after the files were linked.
    const holder = await shop.pool.connect()
    await holder.query('begin; lock table words in access exclusive mode')
    const saving = save(shop)
    await vi.waitFor(async () => {
      const { rows } = await shop.pool.query('select 1 from pg_stat_activity where datname = current_database() and application_name = \'pg_dump\' and wait_event_type = \'Lock\'')
      expect(rows).toHaveLength(1)
    }, { timeout: 10_000 })
    rmSync(join(shop.config.uploadsDir, 'images/one.webp'))
    await holder.query('commit')
    holder.release()
    expect((await saving).uploads.files).toBe(1)
  })

  it('keeps the newest ones of each kind, and always the one just made', async () => {
    const names = []
    for (let count = 0; count < 3; count++) names.push((await save(shop)).name)
    await createBackup(shop.config, shop.pool, await describeCurrent(shop.pool, 'upgrade'))
    const left = await listBackups(shop.config)
    expect(left.filter(({ kind }) => kind === 'manual').map(({ name }) => name)).toEqual([names[2], names[1]])
    expect(left).toHaveLength(3)
    // Made while the clock was years ahead.
    for (const { name } of left) {
      const file = join(shop.config.dataDir, 'backups', name, 'backup.json')
      writeFileSync(file, readFileSync(file, 'utf8').replace(/"createdAt": "\d{4}/, '"createdAt": "2099'))
    }
    const { name } = await save(shop)
    const manual = (await listBackups(shop.config)).filter(({ kind }) => kind === 'manual').map(each => each.name)
    expect(manual).toHaveLength(2)
    expect(manual).toContain(name)
  })

  it('warns about a backup from a newer version, and refuses one that this version cannot use', async () => {
    await migrate(shop.pool, [], '0.3.0')
    const { name, version } = await save(shop)
    expect(version).toBe('0.3.0')
    await closeConnections(shop)
    const { warnings, before } = await restore(shop, name, { replace: true, version: '0.2.0' })
    expect(warnings).toEqual([expect.stringContaining('from version 0.3.0, and this is the older 0.2.0')])
    expect(before).toMatchObject({ kind: 'restore', version: '0.3.0', toVersion: '0.3.0' })
    await migrate(shop.pool, [{ name: '1', sql: '-- safe since 0.3.0: x is unused\nselect 1' }], '0.4.0')
    const needs = await save(shop)
    await closeConnections(shop)
    await expect(restore(shop, needs.name, { replace: true, version: '0.2.0' })).rejects.toThrow('needs version 0.3.0 or newer')
  })

  describe('before an upgrade', () => {
    const first = { name: '1_first', sql: 'create table kept (id int); insert into kept values (1)' }
    const next = { name: '2_next', sql: 'alter table kept add more int' }
    const upgrade = (migrations: { name: string, sql: string }[], config = shop.config) => backupBeforeUpgrade(shop.pool, config, { version: '0.2.0', migrations })
    const names = async () => (await listBackups(shop.config)).map(({ name }) => name).sort()

    it('saves a shop that is about to change, and nothing else', async () => {
      await upgrade([first])
      await migrate(shop.pool, [first], '0.1.0')
      await upgrade([first])
      await upgrade([first, next], { ...shop.config, backupBeforeUpgrade: false })
      expect(await names()).toEqual([])
      const said = vi.spyOn(console, 'info').mockImplementation(() => {})
      await upgrade([first, next])
      expect(await listBackups(shop.config)).toMatchObject([{ kind: 'upgrade', version: '0.1.0', toVersion: '0.2.0' }])
      expect(said).toHaveBeenCalledWith(expect.stringContaining('from version 0.1.0 to 0.2.0'))
      said.mockRestore()
    })

    it('costs no older backup until the change is saved', async () => {
      await migrate(shop.pool, [first], '0.1.0')
      for (let count = 0; count < 3; count++) await createBackup(shop.config, shop.pool, await describeCurrent(shop.pool, 'upgrade'))
      const older = await names()
      await (await upgrade([first, next])).failed()
      expect(await names()).toEqual(older)
      // Cut off twice, such as by a full memory: only the last attempt stays.
      await upgrade([first, next])
      await upgrade([first, next])
      expect(await names()).toHaveLength(4)
      expect(await names()).toEqual(expect.arrayContaining(older))
      const { finished, failed } = await upgrade([first, next])
      await migrate(shop.pool, [first, next], '0.2.0')
      // As after a connection that was lost during COMMIT.
      await failed()
      await finished()
      const left = await listBackups(shop.config)
      expect(left).toHaveLength(3)
      expect(left.filter(({ toVersion }) => toVersion === '0.2.0')).toHaveLength(1)
      expect(left.every(({ unfinished }) => !unfinished)).toBe(true)
    })
  })
})

it('does not start an upgrade without room for the backup, and says so', async () => {
  const first = { name: '1_first', sql: 'create table kept (id int)' }
  await migrate(shop.pool, [first], '0.1.3')
  disk.isFull = true
  await expect(backupBeforeUpgrade(shop.pool, shop.config, { version: '0.2.0', migrations: [first, { name: '2', sql: 'select 1' }] }))
    .rejects.toThrow(/Not enough disk space for a backup: 100 MB are free[\s\S]*Nothing was changed, but the shop is not running[\s\S]*set HOJREH_VERSION=0\.1\.3 in \.env and run: docker compose up -d --wait[\s\S]*HOJREH_BACKUP_BEFORE_UPGRADE=false/)
  expect(readdirSync(join(shop.config.dataDir, 'backups'))).toEqual([])
  expect(existsSync(shop.config.uploadsDir)).toBe(true)
})

describe.each(['deployment.md', 'deployment.fa.md'])('the commands in %s that fetch a backup', (guide) => {
  const script = /```sh\n(cd [^\n]*shop-backups[\s\S]*?)```/.exec(readFileSync(join(import.meta.dirname, '../../docs', guide), 'utf8'))![1]!
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'hojreh-guide-'))
    mkdirSync(join(home, 'bin'))
    mkdirSync(join(home, 'shop-backups'))
    for (let day = 1; day <= 5; day++) writeFileSync(join(home, 'shop-backups', `shop-2020-01-0${day}.tar`), 'older')
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const fetchWith = (ssh: string) => {
    writeFileSync(join(home, 'bin/ssh'), `#!/bin/sh\n${ssh}\n`)
    chmodSync(join(home, 'bin/ssh'), 0o755)
    spawnSync('sh', ['-c', script], { env: { PATH: `${join(home, 'bin')}:${process.env.PATH}`, HOME: home } })
    return readdirSync(join(home, 'shop-backups')).filter(name => name.endsWith('.tar'))
  }

  it('keep what is there when the server does not answer or sends half', () => {
    expect(fetchWith('exit 255')).toHaveLength(5)
    expect(fetchWith('echo half')).toHaveLength(5)
    // Complete as an archive, but not as a backup.
    expect(fetchWith(`cd ${home} && tar -cf - bin`)).toHaveLength(5)
  })

  it('remove old ones only after a complete new one', () => {
    mkdirSync(join(home, '20270101-000000-manual'))
    writeFileSync(join(home, '20270101-000000-manual/backup.json'), '{}')
    const left = fetchWith(`cd ${home} && tar -cf - 20270101-000000-manual`)
    expect(left).toHaveLength(4)
    expect(left.at(-1)).toMatch(/^shop-20[2-9]\d-\d\d-\d\d\.tar$/)
    expect(left).not.toContain('shop-2020-01-01.tar')
  })
})
