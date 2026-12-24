import { createHash } from 'node:crypto'
import { oldestVersion, SAFE_SINCE } from '../server/db/migrate.ts'
import { compareVersions, isPrerelease, minorOf, VERSION } from '../shared/versions.ts'

/** What belongs to a release, as text. `release.ts` reads and writes the files. */
export interface ReleaseFiles {
  package: string
  lock: string
  changelog: string
  released: string
}

export interface MigrationFile { name: string, sql: string }

/** `server/db/released.json`: migrations that servers have applied, which must never change again. */
export interface Released {
  releases: string[]
  migrations: Record<string, string>
}

export const checksum = (sql: string) => createHash('sha256').update(sql).digest('hex')

/** The text below `## [name]`, without the heading. Null when there is no such section. */
export function changelogSection(changelog: string, name: string): string | null {
  const lines = changelog.split('\n')
  const start = lines.findIndex(line => line.startsWith(`## [${name}]`))
  if (start < 0) return null
  const length = lines.slice(start + 1).findIndex(line => line.startsWith('## '))
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n').trim()
}

/** Everything that changes for a release. */
export function prepareRelease(files: ReleaseFiles, migrations: MigrationFile[], version: string, date: string): ReleaseFiles {
  if (!VERSION.test(version)) throw new Error(`${version} is not a version such as 1.2.0 or 1.2.0-rc.1`)
  const current = JSON.parse(files.package).version as string
  if (compareVersions(version, current) <= 0) throw new Error(`${version} is not newer than ${current}`)
  const notes = changelogSection(files.changelog, 'Unreleased')
  if (!notes) throw new Error('CHANGELOG.md has nothing under [Unreleased]')
  const released = JSON.parse(files.released) as Released
  const problems = migrationProblems(migrations, released)
  if (problems.length) throw new Error(problems.join('\n'))

  const lock = JSON.parse(files.lock)
  lock.version = lock.packages[''].version = version
  return {
    package: files.package.replace(/^( {2}"version": ")[^"]*/m, `$1${version}`),
    lock: `${JSON.stringify(lock, null, 2)}\n`,
    changelog: files.changelog.replace('## [Unreleased]', () => `## [Unreleased]\n\n## [${version}] - ${date}`),
    released: `${JSON.stringify({
      releases: [...released.releases, version],
      migrations: Object.fromEntries(migrations.map(({ name, sql }) => [name, checksum(sql)])),
    } satisfies Released, null, 2)}\n`,
  }
}

/** Why a tag cannot be released. */
export function releaseProblems(files: ReleaseFiles, migrations: MigrationFile[], tag: string): string[] {
  const version = tag.replace(/^v/, '')
  if (!tag.startsWith('v') || !VERSION.test(version)) return [`${tag} is not a tag such as v1.2.0 or v1.2.0-rc.1`]
  const problems: string[] = []
  const lock = JSON.parse(files.lock)
  const released = JSON.parse(files.released) as Released
  for (const [name, found] of [['package.json', JSON.parse(files.package).version], ['package-lock.json', lock.version]]) {
    if (found !== version) problems.push(`${name} says ${found}, not ${version}`)
  }
  if (!changelogSection(files.changelog, version)) problems.push(`CHANGELOG.md has no entry for ${version}`)
  if (!released.releases.includes(version)) problems.push(`server/db/released.json does not list ${version}`)
  const missing = migrations.filter(({ name }) => !(name in released.migrations))
  if (missing.length) problems.push(`server/db/released.json does not list ${missing.map(({ name }) => name).join(', ')}`)
  if (problems.length) problems.push('Prepare the release again with: npm run release -- <version>')
  return [...problems, ...migrationProblems(migrations, released)]
}

/** The published releases that servers may come from, newest first: finished ones up to `version`, without the one being released. */
export function earlierReleases(published: string[], version: string, releasing?: string): string[] {
  return finished(published).filter(each => each !== releasing && compareVersions(each, version) <= 0).reverse()
}

/** Image tags that a version takes over. A fix for an older one must not take servers back, however late it is published. */
export function movingTags(published: string[], version: string): string[] {
  if (isPrerelease(version)) return []
  const isNewest = (among: string[]) => among.every(each => compareVersions(version, each) >= 0)
  const releases = finished(published)
  return [
    ...isNewest(releases.filter(each => minorOf(each) === minorOf(version))) ? [minorOf(version)] : [],
    ...isNewest(releases) ? ['latest'] : [],
  ]
}

const finished = (versions: string[]) => versions.filter(version => VERSION.test(version) && !isPrerelease(version)).sort(compareVersions)

/** What everybody with a server has to know, for the end of the release notes. `server/updates.ts` reads the last line. */
export function upgradeNotes(migrations: MigrationFile[], compose: { isChanged: boolean }): string {
  const oldest = oldestVersion(migrations)
  return [
    '### Upgrading', '```sh\ndocker compose pull && docker compose up -d --wait\n```',
    ...compose.isChanged
      ? ['**`compose.yaml` changed.** The command above does not update that file, and the shop runs with the old one too. To get '
        + 'what is new in it, first download it from this release into the folder with `.env`:',
        '```sh\ncp compose.yaml compose.old.yaml && curl -fL -o compose.new.yaml https://github.com/m3di/hojreh/releases/latest/download/compose.yaml && mv compose.new.yaml compose.yaml\n```']
      : [],
    oldest ? `Going back is possible to ${oldest} or newer. Older versions need the backup from before the upgrade.` : 'Going back is possible to every earlier version.',
    `<!-- hojreh: runs-back-to ${oldest ?? 'any'} -->`,
  ].join('\n\n')
}

interface Statement { sql: string, comment: string }

/** Statements without their comments. The comments before and inside each one are kept beside it. */
function statementsOf(source: string): Statement[] {
  const statements: Statement[] = [{ sql: '', comment: '' }]
  for (const [token] of source.matchAll(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|\$(\w*)\$[\s\S]*?\$\1\$|[\s\S]/g)) {
    const last = statements.at(-1)!
    if (token.startsWith('--') || token.startsWith('/*')) last.comment += `${token}\n`
    else if (token === ';') statements.push({ sql: '', comment: '' })
    else last.sql += token.startsWith('\'') ? '\'\'' : token
  }
  return statements.map(({ sql, comment }) => ({ sql: sql.replace(/\s+/g, ' ').trim().toLowerCase(), comment })).filter(({ sql }) => sql)
}

const NAMES = String.raw`(?:"?public"?\.)?"?(\w+)"?`
const CREATED = new RegExp(`\\bcreate (?:unlogged )?table (?:if not exists )?${NAMES}`, 'g')
const REFERENCES = new RegExp(`\\breferences ${NAMES}(?: ?\\([^)]*\\))?((?: on (?:delete|update) (?:cascade|set null|set default|restrict|no action))*)`, 'g')

/** What a statement takes away from the previous version, or refuses to it. `created` are the tables of this migration. */
function troubles({ sql }: Statement, created: ReadonlySet<string>): string[] {
  const found: string[] = []
  const target = new RegExp(`^(?:alter table (?:only )?(?:if exists )?(?:only )?|create unique index .*?\\bon (?:only )?|delete from (?:only )?)${NAMES}`).exec(sql)?.[1]
  for (const [, table, actions] of sql.matchAll(REFERENCES)) {
    if (table !== target && !created.has(table!) && !/on delete (?:cascade|set)/.test(actions!)) found.push(`can stop rows of ${table} from being deleted`)
  }
  // The previous version knows nothing of a table that is new.
  if (target && created.has(target)) return found
  if (/\bdrop (?!not null\b)/.test(sql)) found.push('drops something')
  if (/\brename\b/.test(sql)) found.push('renames something')
  if (/\bset schema\b/.test(sql)) found.push('moves something to another schema')
  if (/\btruncate\b|\bdelete from\b/.test(sql)) found.push('deletes rows')
  if (/\balter (?:column )?[\w"]+ (?:set data )?type\b/.test(sql)) found.push('changes the type of a column')
  if (/\bset not null\b/.test(sql)) found.push('makes a column required')
  if (/\bcreate unique index\b/.test(sql)) found.push('makes values unique')
  if (/\bcreate (?:or replace )?(?:constraint )?(?:trigger|rule)\b|\brow level security\b/.test(sql)) found.push('changes what writing does')
  if (sql.startsWith('alter table')) {
    // Commas inside brackets do not separate actions.
    for (const action of sql.replace(/\((?:[^()]|\([^()]*\))*\)/g, '()').split(',')) {
      if (/\badd (?:constraint|check|unique|primary|foreign|exclude)\b/.test(action)) found.push('adds a rule that old writes can break')
      const added = /\badd (?:column )?(?:if not exists )?(?!constraint\b|check\b|unique\b|primary\b|foreign\b|exclude\b)([\w"]+) .*\bnot null\b/.exec(action)
      if (added && !/\bdefault\b|\bgenerated\b/.test(action)) found.push(`adds the required column ${added[1]} without a default`)
    }
  }
  return found
}

/**
 * Migrations that break the rules. A released one is never edited or removed. A new one does nothing that an older version
 * could not live with, unless a comment right before the statement names the oldest finished release that can, and why:
 * `-- safe since 0.2.0: products.old_name is unused`. Older versions then refuse to start on the changed database.
 *
 * Before the first finished release there is no older version, and only the first rule counts.
 */
export function migrationProblems(migrations: MigrationFile[], released: Released): string[] {
  const problems: string[] = []
  const releases = finished(released.releases)
  const byName = new Map(migrations.map(({ name, sql }) => [name, sql]))
  for (const [name, sum] of Object.entries(released.migrations)) {
    const sql = byName.get(name)
    if (sql === undefined) problems.push(`${name} was released and must not be removed or renamed`)
    else if (checksum(sql) !== sum) problems.push(`${name} was released and must not be edited. Add a new migration instead.`)
  }
  for (const { name, sql } of migrations) {
    if (!/^\d{12}_[a-z0-9_]+$/.test(name)) problems.push(`${name} must be named YYYYMMDDHHMM_what`)
    if (name in released.migrations || !releases.length) continue
    const statements = statementsOf(sql)
    const created = new Set(statements.flatMap(statement => [...statement.sql.matchAll(CREATED)].map(match => match[1]!)))
    for (const statement of statements) {
      const since = [...statement.comment.matchAll(SAFE_SINCE)].map(match => match[1]!)
      const unknown = since.find(version => !releases.includes(version))
      if (unknown) problems.push(`${name} says that something is safe since ${unknown}, which is not a finished release`)
      const found = troubles(statement, created)
      if (!found.length || since.length) continue
      problems.push(`${name} ${found.join(' and ')}, but the version before must still run on the new database. `
        + 'See docs/architecture.md, "Changing the database".')
    }
  }
  return problems
}
