import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isPrerelease } from '../shared/versions.ts'
import { changelogSection, earlierReleases, movingTags, prepareRelease, releaseProblems, upgradeNotes } from './releasing.ts'
import type { ReleaseFiles } from './releasing.ts'

/**
 * prepare <version>   Changes the files for a release. Does not commit, tag or push. `npm run release -- <version>`
 * check <tag>         Fails when the tag cannot be released, otherwise prints facts for the workflow
 * notes <version>     Prints the changelog of a version and how to upgrade to it
 * earlier [version]   Prints the published releases before this code, or before the version being released. Newest first
 * tags <version>      Prints the image tags that move to this version, as things are now
 */
const root = resolve(import.meta.dirname, '..')
const paths: Record<keyof ReleaseFiles, string> = {
  package: 'package.json', lock: 'package-lock.json', changelog: 'CHANGELOG.md',
  released: 'server/db/released.json',
}
const keys = Object.keys(paths) as (keyof ReleaseFiles)[]
const files = Object.fromEntries(keys.map(key => [key, readFileSync(join(root, paths[key]), 'utf8')])) as unknown as ReleaseFiles
const folder = join(root, 'server/db/migrations')
const migrations = readdirSync(folder).filter(file => file.endsWith('.sql')).sort()
  .map(file => ({ name: file.replace(/\.sql$/, ''), sql: readFileSync(join(folder, file), 'utf8') }))

/** From GitHub's list, not from git: a tag whose release failed was never on a server. */
async function publishedReleases(): Promise<string[]> {
  const versions: string[] = []
  for (let page = 1; ; page++) {
    const token = process.env.GITHUB_TOKEN
    const response = await fetch(`https://api.github.com/repos/m3di/hojreh/releases?per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json', ...token ? { authorization: `Bearer ${token}` } : {} }, signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) throw new Error(`GitHub did not list the releases: ${response.status}`)
    const releases = await response.json() as { tag_name: string, draft: boolean }[]
    versions.push(...releases.filter(({ draft }) => !draft).map(({ tag_name }) => tag_name.replace(/^v/, '')))
    if (releases.length < 100) return versions
  }
}

function composeChanged(since: string): boolean {
  const before = execFileSync('git', ['show', `v${since}:compose.yaml`], { cwd: root, encoding: 'utf8' })
  return before !== readFileSync(join(root, 'compose.yaml'), 'utf8')
}

const [command, value] = process.argv.slice(2)
try {
  if (command === 'prepare' && value) {
    const version = value.replace(/^v/, '')
    const next = prepareRelease(files, migrations, version, new Date().toISOString().slice(0, 10))
    for (const key of keys) if (next[key] !== files[key]) writeFileSync(join(root, paths[key]), next[key])
    console.info(`Prepared ${version}. Read the changes, commit and merge them. Then tag that commit and push the tag:\n`
      + `  git tag v${version} && git push origin v${version}`)
  }
  else if (command === 'check' && value) {
    const problems = releaseProblems(files, migrations, value)
    if (problems.length) throw new Error(problems.join('\n'))
    const version = value.slice(1)
    console.info(`version=${version}\nprerelease=${isPrerelease(version)}`)
  }
  else if (command === 'notes' && value) {
    const notes = changelogSection(files.changelog, value)
    if (!notes) throw new Error(`CHANGELOG.md has no entry for ${value}`)
    const [before] = earlierReleases(await publishedReleases(), value, value)
    console.info(`${notes}\n\n${upgradeNotes(migrations, { isChanged: before !== undefined && composeChanged(before) })}`)
  }
  else if (command === 'earlier') {
    console.info(earlierReleases(await publishedReleases(), JSON.parse(files.package).version, value || undefined).join('\n'))
  }
  else if (command === 'tags' && value) {
    console.info(movingTags(await publishedReleases(), value).join(' '))
  }
  else {
    throw new Error('Usage: node scripts/release.ts prepare <version> | check <tag> | notes <version> | earlier [version] | tags <version>')
  }
}
catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
