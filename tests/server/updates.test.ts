import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrate } from '../../server/db/migrate'
import { getVersion } from '../../server/operations/system'
import { createUpdateCheck, startUpdateCheck } from '../../server/updates'
import { allMigrations, EDITOR, mcpActor, testDatabase } from '../support/database'

let dataDir: string
beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'hojreh-updates-')) })
afterEach(() => rmSync(dataDir, { recursive: true, force: true }))

const HOUR = 60 * 60 * 1000
const START = Date.parse('2027-01-01')
const github = (tag: unknown, status = 200, body = 'Notes') => vi.fn(async (..._request: Parameters<typeof fetch>) => Response.json({ tag_name: tag, body }, { status }))
const checkWith = (fetch: ReturnType<typeof github>, options: { version?: string, enabled?: boolean } = {}) =>
  createUpdateCheck({ version: '0.1.0', enabled: true, ...options, dataDir, fetch })

it('finds a newer version and links to its notes', async () => {
  const updates = checkWith(github('v0.2.0'))
  expect(updates.status()).toEqual({ version: '0.1.0', checks: true, checkedAt: null, newer: null })
  await updates.check(START)
  expect(updates.status()).toMatchObject({
    checkedAt: '2027-01-01T00:00:00.000Z', newer: { version: '0.2.0', notes: 'https://github.com/m3di/hojreh/releases/tag/v0.2.0', canGoBack: null },
  })
})

it('asks once a day, also after a restart and after a failure', async () => {
  const fetch = github('v0.2.0', 500)
  await checkWith(fetch).check(START)
  await checkWith(fetch).check(START + 23 * HOUR)
  expect(fetch).toHaveBeenCalledTimes(1)
  const later = checkWith(fetch)
  await later.check(START + 24 * HOUR)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(later.status().newer).toBeNull()
  // A clock that was wrong and is set back.
  await later.check(START - 1000 * HOUR)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('tells nothing about the shop', async () => {
  const fetch = github('v0.2.0')
  await checkWith(fetch).check(START)
  const [url, options] = fetch.mock.calls[0]!
  expect(url).toBe('https://api.github.com/repos/m3di/hojreh/releases/latest')
  expect(options!.headers).toEqual({ 'accept': 'application/vnd.github+json', 'user-agent': 'hojreh' })
  expect(options!.body).toBeUndefined()
})

it('stays quiet when turned off, without a connection, and about odd or older answers', async () => {
  const off = github('v9.0.0')
  await checkWith(off, { enabled: false }).check(START)
  expect(off).not.toHaveBeenCalled()
  for (const fetch of [vi.fn(async () => { throw new TypeError('fetch failed') }), github('v0.1.0'), github('v0.0.9'), github('v0.2.0-rc.1'), github('<b>9</b>'), github(null)]) {
    rmSync(join(dataDir, 'update-check.json'), { force: true })
    const updates = checkWith(fetch)
    await updates.check(START)
    expect(updates.status().newer).toBeNull()
  }
})

describe('system.get-version', () => {
  let shop: Awaited<ReturnType<typeof testDatabase>>
  let stop = () => {}
  beforeEach(async () => { shop = await testDatabase() })
  afterEach(async () => {
    stop()
    await shop.pool.end()
  })
  const ask = async (version: string, runsBackTo?: string) => {
    stop = startUpdateCheck({ version, enabled: true, dataDir, fetch: github('v0.3.0', 200, runsBackTo && `Notes\n<!-- hojreh: runs-back-to ${runsBackTo} -->`) })
    await vi.waitFor(async () => expect((await shop.run(getVersion, {}, EDITOR)).newer).not.toBeNull())
    const { upgrade, goBack } = await shop.run(getVersion, {}, mcpActor(new Set(['settings.read'])))
    return { steps: upgrade!.steps.join('\n'), goBack }
  }

  it('gives agents and all staff the steps, with a way back only when it works', async () => {
    const { steps } = await ask('0.2.4', '0.2.0')
    expect(steps).toMatch(/docker compose pull && docker compose up -d[\s\S]*HOJREH_VERSION=0\.2\.4/)
    expect(steps).not.toContain('refuses')
  })
  it('says when the way back needs the backup', async () => {
    const { steps } = await ask('0.1.4', '0.2.0')
    expect(steps).toMatch(/0\.1\.4 does not run on the changed database[\s\S]*backup/)
    expect(steps).not.toContain('HOJREH_VERSION=0.1.4')
  })
  it('says that it is not known when the release does not tell', async () => {
    expect((await ask('0.1.4')).steps).toContain('It refuses to start if it is too old')
  })
  it('offers the version before only while the database fits it', async () => {
    await migrate(shop.pool, allMigrations(), '0.1.0')
    await migrate(shop.pool, allMigrations(), '0.2.0')
    expect((await ask('0.2.0')).goBack).toMatchObject({ version: '0.1.0', step: expect.stringContaining('HOJREH_VERSION=0.1.0') })
    await shop.pool.query('update app_version set oldest = \'0.2.0\'')
    stop()
    expect((await ask('0.2.0')).goBack).toBeNull()
  })
})
