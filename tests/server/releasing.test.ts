import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { changelogSection, checksum, earlierReleases, migrationProblems, movingTags, prepareRelease, releaseProblems, upgradeNotes } from '../../scripts/releasing'
import type { Released, ReleaseFiles } from '../../scripts/releasing'
import { compareVersions } from '../../shared/versions'
import { allMigrations } from '../support/database'

const root = join(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const files = (): ReleaseFiles => ({
  package: read('package.json'), lock: read('package-lock.json'), changelog: '# Changelog\n\n## [Unreleased]\n\n### Added\n- A thing for $1\n', released: '{ "releases": [], "migrations": {} }',
})
const none: Released = { releases: ['0.1.0'], migrations: {} }

describe('migrations of this repository', () => {
  it('leave released ones alone, and what the previous version uses', () => {
    expect(migrationProblems(allMigrations(), JSON.parse(read('server/db/released.json')))).toEqual([])
  })
})

describe('migrationProblems', () => {
  const problems = (sql: string, released = none) => migrationProblems([{ name: '202701010000_change', sql }], released)

  it.each([
    'drop table products;', 'alter table products drop column title', 'alter table products drop title', 'alter table products rename to items',
    'alter table products rename column title to name', 'ALTER TABLE products\n  ALTER COLUMN price TYPE text', 'alter table products alter price set not null',
    'alter table products add weight integer not null', 'alter table products add column a text, add b numeric(3, 1) not null',
    'alter table products alter column price drop default', 'drop index products_idx', 'alter table products drop constraint products_check',
    'alter table products set schema old', 'delete from products where price = 0', 'create unique index products_title on products (title)',
    'alter table products add constraint positive check (price > 0)', 'alter table products add check (price > 0)',
    'alter table products add constraint c foreign key (category) references categories (id) on delete cascade', 'alter table products add primary key (id)',
    'create table a (id int primary key, product int references products (id))', 'alter table a add product int references public.products',
    'create trigger t before insert on products execute function f()',
    'truncate products', 'do $$ begin drop table products; end $$', 'select 1; /* fine */ drop view shown',
  ])('refuses: %s', sql => expect(problems(sql)).toHaveLength(1))

  it.each([
    'create table a (id int primary key, name text not null)', 'alter table a add b text', 'alter table a add b int not null default 0',
    'alter table a alter column b drop not null', '-- drop table a\nselect 1', 'insert into a values (\'drop table a; rename\')',
    'create table a (b int); create unique index a_idx on a (b); alter table a add constraint c check (b is not null); delete from a',
    'create table a (id int primary key, parent int references a (id), product int references products (id) on delete cascade)',
    'create index products_title on products (title)',
  ])('allows: %s', sql => expect(problems(sql)).toEqual([]))

  it('accepts a reason that names the oldest finished release that can live with it', () => {
    const sql = '-- safe since 0.2.0: products.old is unused\nalter table products drop column old;\nalter table products drop column other;'
    const other = expect.stringContaining('drops something, but the version before')
    expect(problems(sql)).toEqual([expect.stringContaining('0.2.0, which is not a finished release'), other])
    expect(problems(sql, { ...none, releases: ['0.1.0', '0.2.0'] })).toEqual([other])
    // A candidate is not something servers can go back to.
    expect(problems(sql.replace('0.2.0', '0.2.0-rc.1'), { ...none, releases: ['0.1.0', '0.2.0-rc.1'] })).toHaveLength(2)
  })

  it('asks for nothing before there is a finished release', () => {
    expect(problems('drop table a', { releases: ['0.1.0-rc.1'], migrations: {} })).toEqual([])
  })

  it('refuses to edit, rename or remove a released one', () => {
    const released = { releases: ['0.1.0'], migrations: { '202701010000_change': checksum('select 1') } }
    expect(problems('select 1', released)).toEqual([])
    expect(problems('select 2', released)).toEqual([expect.stringContaining('must not be edited')])
    expect(migrationProblems([], released)).toEqual([expect.stringContaining('must not be removed')])
  })
})

describe('a release', () => {
  const migrations = [{ name: '202701010000_first', sql: 'create table a ()' }]

  it('is prepared so that its tag passes, and no other', () => {
    const ready = prepareRelease(files(), migrations, '3.4.0', '2027-01-02')
    expect(releaseProblems(ready, migrations, 'v3.4.0')).toEqual([])
    expect(changelogSection(ready.changelog, '3.4.0')).toBe('### Added\n- A thing for $1')
    expect(changelogSection(ready.changelog, 'Unreleased')).toBe('')
    expect(releaseProblems(ready, migrations, 'v3.4.1').join()).toMatch(/package\.json says 3\.4\.0.*package-lock\.json.*no entry for 3\.4\.1/s)
    expect(releaseProblems(ready, migrations, '3.4.0')).toHaveLength(1)
    const added = [...migrations, { name: '202701020000_late', sql: 'create table b ()' }]
    expect(releaseProblems(ready, added, 'v3.4.0').join()).toContain('does not list 202701020000_late')
  })

  it('is what servers follow by default', () => {
    expect(read('compose.yaml')).toContain('/hojreh}:${HOJREH_VERSION:-latest}')
    expect(read('.env.example')).toContain('\nHOJREH_VERSION=latest\n')
  })

  it('needs a newer version and something to tell', () => {
    expect(() => prepareRelease({ ...files(), changelog: '## [Unreleased]\n' }, migrations, '3.4.0', '')).toThrow('nothing under')
    expect(() => prepareRelease(files(), migrations, '3.4', '')).toThrow('not a version')
    expect(() => prepareRelease(files(), migrations, '0.0.0', '')).toThrow('not newer')
  })

  it('moves the image tags only forward, however late it is published', () => {
    const published = ['0.1.0', '0.1.1', '0.2.0', '0.3.0-rc.1', 'other']
    expect(movingTags(published, '0.3.0')).toEqual(['0.3', 'latest'])
    expect(movingTags(published, '0.1.2')).toEqual(['0.1'])
    expect(movingTags([...published, '0.1.2'], '0.1.1')).toEqual([])
    expect(movingTags([...published, '0.3.0'], '0.2.0')).toEqual(['0.2'])
    expect(movingTags(published, '0.3.0-rc.2')).toEqual([])
    expect(movingTags([], '0.1.0')).toEqual(['0.1', 'latest'])
  })

  it('is compared with the finished releases before it', () => {
    const published = ['0.1.0', '0.10.0', '0.2.0', '0.11.0-rc.1']
    expect(earlierReleases(published, '0.11.0')).toEqual(['0.10.0', '0.2.0', '0.1.0'])
    expect(earlierReleases(published, '0.10.0', '0.10.0')).toEqual(['0.2.0', '0.1.0'])
    expect(earlierReleases([], '0.1.0')).toEqual([])
  })

  it('says how far back one can go, and whether compose.yaml changed', () => {
    const removes = [{ name: 'a', sql: '-- safe since 0.2.0: x\ndrop table x' }, { name: 'b', sql: '-- safe since 0.10.0: y\ndrop table y' }]
    expect(upgradeNotes(removes, { isChanged: true })).toMatch(/compose\.yaml` changed[\s\S]*to 0\.10\.0 or newer[\s\S]*<!-- hojreh: runs-back-to 0\.10\.0 -->$/)
    const plain = upgradeNotes(migrations, { isChanged: false })
    expect(plain).toMatch(/<!-- hojreh: runs-back-to any -->$/)
    expect(plain).not.toContain('changed')
  })

  it('explains itself on the command line', () => {
    const run = (...args: string[]) => execFileSync(process.execPath, ['scripts/release.ts', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
    expect(() => run('check', 'v99.0.0')).toThrow(/package\.json says/)
  })
})

it('compares versions', () => {
  const sorted = ['0.9.0', '0.10.0-alpha', '0.10.0-rc.2', '0.10.0-rc.10', '0.10.0-rc.10.1', '0.10.0', '1.0.0']
  expect([...sorted].reverse().sort(compareVersions)).toEqual(sorted)
  expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
  expect(() => compareVersions('latest', '1.0.0')).toThrow('Not a version')
})
