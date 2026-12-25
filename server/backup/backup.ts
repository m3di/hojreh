import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { constants, createReadStream } from 'node:fs'
import type { Stats } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type pg from 'pg'
import { compareVersions } from '../../shared/versions.ts'
import { installedVersion } from '../db/migrate.ts'
import { dumpDatabase, restoreDatabase } from './postgres-tools.ts'

/*
 * A backup is a folder in `backups/`, beside `uploads/`: `database.dump`, `uploads/`, `uploads.json` with the checksum of each
 * file, and `backup.json`. Stored files never change, so the copy of `uploads/` is made of hard links and takes no room until
 * the shop deletes a file. This and `command.ts` also run outside the server, straight from their source: only Node's own
 * modules, `pg` and the files that `nuxt.config.ts` copies, with `.ts`.
 */

export interface BackupPlace {
  databaseUrl: string
  dataDir: string
  uploadsDir: string
  secretKey: Buffer
}

/** Who made it: a person or a schedule, the start of a new version, or a restore that replaced a shop. */
export type BackupKind = 'manual' | 'upgrade' | 'restore'

export interface Backup {
  format: 1
  name: string
  kind: BackupKind
  /** The version whose shop this is. Null when that one did not tell. */
  version: string | null
  /** For an automatic one: the version that was about to take over. */
  toVersion: string | null
  /** The oldest version that runs on this database. Null when every one does. */
  oldest: string | null
  /** Set until the upgrade that it was made for is saved. */
  unfinished?: boolean
  createdAt: string
  /** Tells whether a key is the one this shop used, without telling anything about it. */
  keyCheck: string
  database: { bytes: number, sha256: string }
  uploads: { files: number, bytes: number, sha256: string }
}

/** Checksums of the stored files. The time tells whether a file is still the one that was read. */
type FileList = Record<string, { bytes: number, sha256: string, modified: number }>

const MB = 1024 * 1024
/** Free space that stays free, so that the database can keep writing. */
const KEPT_FREE = 500 * MB
export const KEPT_AUTOMATIC = 3
const NAME = /^\d{8}-\d{6}-(?:manual|upgrade|restore)(?:-\d+)?$/

const backupsIn = (place: BackupPlace) => join(place.dataDir, 'backups')
const megabytes = (bytes: number) => `${Math.ceil(bytes / MB)} MB`
const keyCheck = (key: Buffer) => createHmac('sha256', key).update('hojreh backup').digest('hex').slice(0, 16)

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

const statOrNull = (path: string) => stat(path).catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return null
  throw error
})

/** Stored files, as paths inside the folder. Unfinished uploads are not among them, and what is deleted meanwhile is left out. */
async function filesIn(folder: string): Promise<Map<string, Stats>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const files = new Map<string, Stats>()
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.endsWith('.tmp')) continue
    const path = join(entry.parentPath, entry.name)
    const found = await statOrNull(path)
    if (found) files.set(relative(folder, path), found)
  }
  return files
}

async function requireSpace(folder: string, bytes: number): Promise<void> {
  const { bavail, bsize } = await statfs(folder)
  if (bavail * bsize >= bytes + KEPT_FREE) return
  throw new Error(`Not enough disk space for a backup: ${megabytes(bavail * bsize)} are free, and it needs up to `
    + `${megabytes(bytes + KEPT_FREE)}. "docker image prune" removes images that are no longer used.`)
}

/** A hard link, or a copy on a file system without them. False when the shop deleted the file a moment ago. */
async function linkFile(from: string, to: string, bytes: number): Promise<boolean> {
  await mkdir(dirname(to), { recursive: true })
  try {
    try {
      await link(from, to)
    }
    catch (error) {
      if (!['EPERM', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await requireSpace(dirname(to), bytes)
      await copyFile(from, to, constants.COPYFILE_EXCL)
    }
    return true
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Adds the files that the unfinished backup does not have yet. */
async function collectFiles(from: string, to: string): Promise<void> {
  for (const [path, { size }] of await filesIn(from)) {
    if (!await statOrNull(join(to, path))) await linkFile(join(from, path), join(to, path), size)
  }
}

/** Puts the wanted files in place, also over ones with other content. Nobody ever sees half a file. */
async function replaceFiles(from: string, to: string, list: FileList): Promise<void> {
  for (const [path, { bytes, sha256: wanted }] of Object.entries(list)) {
    const [source, target] = [join(from, path), join(to, path)]
    const [mine, theirs] = [await stat(source), await statOrNull(target)]
    if (theirs && (theirs.ino === mine.ino && theirs.dev === mine.dev)) continue
    if (theirs?.size === bytes && await sha256(target) === wanted) continue
    const temporary = `${target}.${randomBytes(8).toString('hex')}.tmp`
    try {
      if (!await linkFile(source, temporary, bytes)) throw new Error(`${path} disappeared from the backup`)
      await rename(temporary, target)
    }
    catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }
}

/** Checksums of the files in a new backup. One that an earlier backup shares and nobody touched is not read again. */
async function describeFiles(uploads: string, earlier: string | null): Promise<FileList> {
  const known: FileList = earlier ? await readFile(join(earlier, 'uploads.json'), 'utf8').then(text => JSON.parse(text), () => ({})) : {}
  const list: FileList = {}
  for (const [path, { size: bytes, mtimeMs: modified, ino }] of await filesIn(uploads)) {
    const before = known[path]
    const isSame = before?.bytes === bytes && before.modified === modified && (await statOrNull(join(earlier!, 'uploads', path)))?.ino === ino
    list[path] = { bytes, modified, sha256: isSame ? before.sha256 : await sha256(join(uploads, path)) }
  }
  return list
}

/** Newest first. Folders without a readable `backup.json` are left out. */
export async function listBackups(place: BackupPlace): Promise<Backup[]> {
  const names = await readdir(backupsIn(place)).catch(() => [])
  const found = await Promise.all(names.filter(name => NAME.test(name)).map(async (name) => {
    try { return JSON.parse(await readFile(join(backupsIn(place), name, 'backup.json'), 'utf8')) as Backup }
    catch { return null }
  }))
  return found.filter(backup => backup !== null).sort((a, b) => a.createdAt < b.createdAt ? 1 : -1)
}

export const removeBackup = (place: BackupPlace, { name }: Pick<Backup, 'name'>) =>
  rm(join(backupsIn(place), name), { recursive: true, force: true })

/** A folder that becomes a backup only by being renamed, so a crash never leaves half of one. */
async function unfinishedFolder(place: BackupPlace): Promise<string> {
  const folder = backupsIn(place)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  for (const name of await readdir(folder)) {
    if (!name.startsWith('unfinished-')) continue
    const found = await stat(join(folder, name)).catch(() => null)
    if (found && Date.now() - found.mtimeMs > 24 * 60 * 60 * 1000) await rm(join(folder, name), { recursive: true, force: true })
  }
  return mkdtemp(join(folder, 'unfinished-'))
}

export interface NewBackup {
  kind: BackupKind
  version: string | null
  toVersion?: string | null
  oldest?: string | null
  unfinished?: boolean
}

/** Makes a backup while the shop runs. `pruneBackups` then removes old ones. */
export async function createBackup(place: BackupPlace, pool: pg.Pool, options: NewBackup): Promise<Backup> {
  const folder = await unfinishedFolder(place)
  try {
    const { rows } = await pool.query<{ size: string }>('select pg_database_size(current_database()) as size')
    await requireSpace(folder, Number(rows[0]!.size))
    const [dump, uploads] = [join(folder, 'database.dump'), join(folder, 'uploads')]
    await mkdir(uploads)
    // Files are stored before the row that names them, and deleted after it. Those there right before the moment that the
    // dump shows, and those there right after it, are all that it can name. What is deleted during the dump stays linked.
    await collectFiles(place.uploadsDir, uploads)
    const client = await pool.connect()
    let failure: Error | undefined
    try {
      await client.query('begin transaction isolation level repeatable read read only')
      const { rows: [moment] } = await client.query<{ id: string }>('select pg_export_snapshot() as id')
      await collectFiles(place.uploadsDir, uploads)
      await dumpDatabase(place.databaseUrl, dump, moment!.id)
      await client.query('commit')
    }
    catch (error) {
      failure = error as Error
      throw error
    }
    finally {
      client.release(failure)
    }

    const createdAt = new Date().toISOString()
    const stamp = createdAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
    const taken = new Set(await readdir(backupsIn(place)))
    let name = `${stamp}-${options.kind}`
    for (let number = 2; taken.has(name); number++) name = `${stamp}-${options.kind}-${number}`
    const newest = (await listBackups(place))[0]
    const list = await describeFiles(uploads, newest ? join(backupsIn(place), newest.name) : null)
    await writeFile(join(folder, 'uploads.json'), JSON.stringify(list))
    const sizes = Object.values(list).map(({ bytes }) => bytes)
    const backup: Backup = {
      format: 1, name, kind: options.kind, version: options.version, toVersion: options.toVersion ?? null, oldest: options.oldest ?? null,
      createdAt, keyCheck: keyCheck(place.secretKey),
      database: { bytes: (await stat(dump)).size, sha256: await sha256(dump) },
      uploads: { files: sizes.length, bytes: sizes.reduce((sum, size) => sum + size, 0), sha256: await sha256(join(folder, 'uploads.json')) },
      ...options.unfinished ? { unfinished: true } : {},
    }
    await writeFile(join(folder, 'backup.json'), JSON.stringify(backup, null, 2))
    await rename(folder, join(backupsIn(place), name))
    return backup
  }
  catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}

/** Deletes the oldest of one kind. Those in `spare` are kept and counted, whatever their date: a clock can be wrong. */
export async function pruneBackups(place: BackupPlace, kind: BackupKind, keep: number, spare: string[] = []): Promise<void> {
  const same = (await listBackups(place)).filter(backup => backup.kind === kind)
  const others = same.filter(({ name }) => !spare.includes(name))
  for (const old of others.slice(Math.max(0, keep - (same.length - others.length)))) await removeBackup(place, old)
}

/** The upgrade that these were made for is saved, so they are kept like any other. */
export async function markFinished(place: BackupPlace): Promise<void> {
  for (const { unfinished, ...backup } of await listBackups(place)) {
    if (!unfinished) continue
    const file = join(backupsIn(place), backup.name, 'backup.json')
    await writeFile(`${file}.tmp`, JSON.stringify(backup, null, 2))
    await rename(`${file}.tmp`, file)
  }
}

/** Whether a path in the list of stored files is one that `filesIn` could have written. */
const staysInside = (path: string) => !/[\\\0]/.test(path) && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')

/** A link in an imported backup could lead to any file of this server. Backups have only files and folders. */
async function refuseLinks(folder: string): Promise<void> {
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() || entry.isDirectory()) continue
    throw new Error(`This backup has something else than files in it: ${relative(folder, join(entry.parentPath, entry.name))}. Do not use it`)
  }
}

/** Reads a backup and compares everything with its checksums. `damaged` lists stored files that are missing or different. */
async function checkBackup(folder: string): Promise<{ backup: Backup, list: FileList, damaged: string[] }> {
  if (await statOrNull(folder)) await refuseLinks(folder)
  const backup = await readFile(join(folder, 'backup.json'), 'utf8').then(text => JSON.parse(text) as Backup, () => null)
  if (!backup || !NAME.test(backup.name)) throw new Error('This is not a complete backup of a shop')
  if (backup.format !== 1) throw new Error('A newer version of Hojreh made this backup. Restore it with that version.')
  const matches = async (file: string, wanted: string) => await statOrNull(join(folder, file)) && await sha256(join(folder, file)) === wanted
  if (!await matches('database.dump', backup.database.sha256) || !await matches('uploads.json', backup.uploads.sha256)) {
    throw new Error('The backup is damaged or incomplete')
  }
  const list = JSON.parse(await readFile(join(folder, 'uploads.json'), 'utf8')) as FileList
  // The checksums are in the backup too, so they say nothing about who made it.
  const strange = Object.keys(list).find(path => !staysInside(path))
  if (strange !== undefined) throw new Error(`This backup names a file outside of its folder: ${JSON.stringify(strange)}. Do not use it`)
  const damaged = []
  for (const [path, { sha256: wanted }] of Object.entries(list)) if (!await matches(join('uploads', path), wanted)) damaged.push(path)
  return { backup, list, damaged }
}

async function runTar(args: string[], streams: { input?: Readable, output?: Writable }): Promise<void> {
  const child = spawn('tar', args, { stdio: [streams.input ? 'pipe' : 'ignore', streams.output ? 'pipe' : 'ignore', 'pipe'] })
  let said = ''
  child.stderr!.on('data', chunk => said = (said + chunk).slice(-1000))
  const closed = once(child, 'close')
  await Promise.all([
    // tar stops reading at the end of the archive, so an error here says nothing. Its exit code does.
    streams.input && pipeline(streams.input, child.stdin!).catch(() => {}),
    streams.output && pipeline(child.stdout!, streams.output),
  ])
  const [code] = await closed
  if (code !== 0) throw new Error(`The backup could not be ${streams.input ? 'read' : 'written'}: ${said.trim()}`)
}

/** Writes a backup as one tar file, to keep it somewhere else. */
export async function exportBackup(place: BackupPlace, name: string, output: Writable): Promise<void> {
  if (!NAME.test(name)) throw new Error(`There is no backup named ${name}`)
  await checkBackup(join(backupsIn(place), name))
  // `backup.json` comes last, so an archive that lists it was written to its end.
  const parts = ['database.dump', 'uploads', 'uploads.json', 'backup.json'].map(part => `${name}/${part}`)
  await runTar(['--create', '--file=-', `--directory=${backupsIn(place)}`, ...parts], { output })
}

/** Reads such a tar file and stores it among this server's backups. */
export async function importBackup(place: BackupPlace, input: Readable): Promise<Backup> {
  const folder = await unfinishedFolder(place)
  try {
    await runTar(['--extract', '--file=-', `--directory=${folder}`, '--strip-components=1', '--no-same-owner', '--no-same-permissions'], { input })
    const { backup } = await checkBackup(folder)
    const target = join(backupsIn(place), backup.name)
    const existing = await checkBackup(target).catch(() => null)
    if (existing && !existing.damaged.length && existing.backup.database.sha256 === backup.database.sha256) {
      await rm(folder, { recursive: true, force: true })
      return existing.backup
    }
    // Never over another one. A damaged one stays too, under its name, for a person to look at.
    if (await stat(target).catch(() => null)) await rename(target, join(backupsIn(place), `replaced-${randomBytes(4).toString('hex')}-${backup.name}`))
    await rename(folder, target)
    return backup
  }
  catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
}

export interface RestoreOptions {
  name: string
  /** The version that runs this, and that will use the restored shop. */
  version: string
  /** The database holds a shop already, and may be replaced. */
  replace: boolean
  /** Accept that stored secrets, such as payment keys, cannot be read with this server's key. */
  otherKey: boolean
  /** Leaves out the backup of the shop that is replaced, for a database that cannot be read any more. */
  withoutBackup: boolean
  /** Restore the rest although some stored files are damaged. They stay as they are on this server. */
  despiteDamage: boolean
}

/** Puts a backup in place. The shop must be stopped. Returns the backup of what was there before. */
export async function restoreBackup(place: BackupPlace, pool: pg.Pool, options: RestoreOptions): Promise<{ restored: Backup, before: Backup | null, warnings: string[] }> {
  const folder = join(backupsIn(place), options.name)
  if (!NAME.test(options.name)) throw new Error(`There is no backup named ${options.name}`)
  const { backup: restored, list, damaged } = await checkBackup(folder)
  const warnings: string[] = []
  if (damaged.length) {
    const what = `${damaged.length} stored files in this backup are damaged or missing, such as ${damaged[0]}`
    if (!options.despiteDamage) throw new Error(`${what}. Try another backup, or add --despite-damage to restore everything else.`)
    warnings.push(what)
  }
  if (restored.oldest && compareVersions(options.version, restored.oldest) < 0) {
    throw new Error(`This backup needs version ${restored.oldest} or newer, and this is ${options.version}. Set HOJREH_VERSION=${restored.version ?? restored.oldest} in .env first.`)
  }
  if (restored.version && compareVersions(options.version, restored.version) < 0) {
    warnings.push(`This backup is from version ${restored.version}, and this is the older ${options.version}. The shop runs, but what is new in ${restored.version} is not shown`)
  }
  if (restored.keyCheck !== keyCheck(place.secretKey) && !options.otherKey) {
    throw new Error('HOJREH_SECRET_KEY is not the key this shop had, so its stored secrets, such as payment keys, could not be '
      + 'read. Put the old key in .env. If it is lost, add --other-key and enter those secrets again in the panel.')
  }
  const { rows: others } = await pool.query(`select 1 from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'`)
  if (others.length) throw new Error('Something still uses the database. Stop the shop first: docker compose stop app')
  const { rows: tables } = await pool.query('select 1 from pg_tables where schemaname = \'public\' limit 1')
  if (tables.length && !options.replace) {
    throw new Error('The database already holds a shop. Add --replace to put the backup in its place.')
  }

  const before = tables.length && !options.withoutBackup
    ? await createBackup(place, pool, await describeCurrent(pool, 'restore', restored.version))
    : null
  // The files first: until the database is replaced, additional ones do no harm.
  const uploads = join(folder, 'uploads')
  await mkdir(place.uploadsDir, { recursive: true })
  await replaceFiles(uploads, place.uploadsDir, Object.fromEntries(Object.entries(list).filter(([path]) => !damaged.includes(path))))
  await restoreDatabase(place.databaseUrl, join(folder, 'database.dump'))
  if (before) {
    // What only the replaced shop had is in its backup.
    for (const path of (await filesIn(place.uploadsDir)).keys()) if (!(path in list)) await rm(join(place.uploadsDir, path), { force: true })
    await pruneBackups(place, 'restore', KEPT_AUTOMATIC, [before.name, restored.name])
  }
  return { restored, before, warnings }
}

/** The shop that is in the database now, for the backup of it. */
export async function describeCurrent(pool: pg.Pool, kind: BackupKind, toVersion: string | null = null): Promise<NewBackup> {
  const installed = await installedVersion(pool)
  return { kind, version: installed?.current ?? null, toVersion, oldest: installed?.oldest ?? null }
}
