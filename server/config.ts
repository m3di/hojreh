import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface Config {
  databaseUrl: string
  /** Public origin of the shop, such as https://shop.example */
  url: string
  /** 32 bytes that encrypt stored secrets. */
  secretKey: Buffer
  setupToken: string | null
  uploadsDir: string
  /** Read the visitor's address from X-Forwarded-For. Only right behind a proxy that sets it. */
  trustProxy: boolean
}

type Env = Record<string, string | undefined>

/** Reads the configuration and reports every problem at once, naming variables but never their values. */
export function loadConfig(env: Env, options: { dev: boolean }): Config {
  const problems: string[] = []
  const dataDir = resolve(env.HOJREH_DATA_DIR || '.data')

  const databaseUrl = env.DATABASE_URL ?? ''
  if (!databaseUrl) problems.push('DATABASE_URL is required')

  let url = env.HOJREH_URL || (options.dev ? 'http://localhost:5173' : '')
  try {
    const parsed = new URL(url)
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('protocol')
    url = parsed.origin
  }
  catch {
    problems.push('HOJREH_URL must be the public address of the shop, such as https://shop.example')
  }

  const encodedKey = env.HOJREH_SECRET_KEY || (options.dev ? developmentKey(dataDir) : '')
  const secretKey = Buffer.from(encodedKey, 'base64')
  if (secretKey.length !== 32) {
    problems.push('HOJREH_SECRET_KEY must be 32 random bytes in base64: openssl rand -base64 32')
  }

  const setupToken = env.HOJREH_SETUP_TOKEN || null
  if (setupToken && setupToken.length < 20) problems.push('HOJREH_SETUP_TOKEN must have at least 20 characters')

  if (problems.length) throw new Error(`Configuration problems:\n- ${problems.join('\n- ')}`)
  return {
    databaseUrl,
    url,
    secretKey,
    setupToken,
    uploadsDir: join(dataDir, 'uploads'),
    trustProxy: env.HOJREH_TRUST_PROXY === 'true',
  }
}

/** Settings that are allowed but probably a mistake. Printed at start. */
export function configWarnings(config: Config): string[] {
  const warnings: string[] = []
  if (config.url.startsWith('https:') && !config.trustProxy) {
    warnings.push('HOJREH_URL is https but HOJREH_TRUST_PROXY is not true. Behind a proxy every visitor then seems to '
      + 'have the same address, and one stranger\'s failed sign-ins can lock out all staff. Set it to true when '
      + 'your proxy adds X-Forwarded-For.')
  }
  return warnings
}

/** Development only: a key kept beside the development database, so stored secrets survive a restart. */
function developmentKey(dataDir: string): string {
  const file = join(dataDir, 'development.key')
  try {
    return readFileSync(file, 'utf8').trim()
  }
  catch {
    const key = randomBytes(32).toString('base64')
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(file, key, { mode: 0o600 })
    return key
  }
}
