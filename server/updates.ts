import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compareVersions, isPrerelease, VERSION } from '../shared/versions'

const REPOSITORY = 'm3di/hojreh'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export interface UpdateStatus {
  version: string
  /** False when it is turned off. */
  checks: boolean
  /** Null until the first answer. */
  checkedAt: string | null
  /** The newest version, only when it is newer than this one. */
  newer: {
    version: string
    notes: string
    /** Whether this version still runs after that upgrade. Null when the release does not say. */
    canGoBack: boolean | null
  } | null
}

interface Options {
  version: string
  enabled: boolean
  dataDir: string
  fetch?: typeof fetch
}

/**
 * Asks GitHub for the newest release, at most once a day. The time of the last question is kept in a file, so that a server
 * that restarts often does not ask more often. The request names neither the shop nor its version, and a failure is silent:
 * a shop has to work where GitHub cannot be reached.
 */
export function createUpdateCheck({ version, enabled, dataDir, fetch: ask = fetch }: Options) {
  const file = join(dataDir, 'update-check.json')
  let known: { askedAt: number, checkedAt: string | null, latest: string | null, runsBackTo: string | null } = { askedAt: 0, checkedAt: null, latest: null, runsBackTo: null }

  async function check(now = Date.now()): Promise<void> {
    if (!enabled) return
    if (!known.askedAt) {
      const stored = await readFile(file, 'utf8').then(text => JSON.parse(text), () => null)
      if (typeof stored?.askedAt === 'number') known = { ...known, ...stored }
    }
    // A clock that was set back must not stop the check for good.
    if (known.askedAt <= now && now - known.askedAt < DAY) return
    known.askedAt = now
    await writeFile(file, JSON.stringify(known)).catch(() => {})
    try {
      const response = await ask(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
        headers: { 'accept': 'application/vnd.github+json', 'user-agent': 'hojreh' }, signal: AbortSignal.timeout(10_000),
      })
      const release = response.ok ? await response.json() as { tag_name?: unknown, body?: unknown } : {}
      const latest = String(release.tag_name).replace(/^v/, '')
      // Written by `upgradeNotes` in scripts/releasing.ts.
      const runsBackTo = /<!-- hojreh: runs-back-to (any|\d+\.\d+\.\d+) -->/.exec(String(release.body))?.[1] ?? null
      if (!VERSION.test(latest) || isPrerelease(latest)) return
      known = { askedAt: now, checkedAt: new Date(now).toISOString(), latest, runsBackTo }
      await writeFile(file, JSON.stringify(known))
    }
    catch {
      // Tomorrow again.
    }
  }

  function status(): UpdateStatus {
    const { latest, checkedAt, runsBackTo } = known
    const canGoBack = runsBackTo === null ? null : (runsBackTo === 'any' || compareVersions(version, runsBackTo) >= 0)
    const isNewer = enabled && latest !== null && VERSION.test(latest) && compareVersions(latest, version) > 0
    return {
      version, checks: enabled, checkedAt: enabled ? checkedAt : null,
      newer: isNewer ? { version: latest, notes: `https://github.com/${REPOSITORY}/releases/tag/v${latest}`, canGoBack } : null,
    }
  }

  return { check, status }
}

let current: ReturnType<typeof createUpdateCheck> | undefined

/** Checks now and every hour whether a day has passed. Returns how to stop. */
export function startUpdateCheck(options: Options): () => void {
  current = createUpdateCheck(options)
  void current.check()
  const timer = setInterval(() => void current?.check(), HOUR)
  timer.unref()
  return () => clearInterval(timer)
}

export function updateStatus(): UpdateStatus {
  if (!current) throw new Error('The server has not started yet')
  return current.status()
}
