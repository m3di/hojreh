import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import pg from 'pg'
import { startPostgres } from './postgres.ts'

/**
 * Starts the built server on a new database and uses it over HTTP: setup, sign-in, a theme change and
 * its publication, then a restart. Run `npm run build` first.
 */
const entry = resolve(import.meta.dirname, '../.output/server/index.mjs')
assert(existsSync(entry), 'Run `npm run build` first')

const folder = mkdtempSync(join(tmpdir(), 'hojreh-smoke-'))
const database = await startPostgres(join(folder, 'postgres'), { keep: false })
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address() as AddressInfo
probe.close()

const origin = `http://127.0.0.1:${port}`
const env = {
  PATH: process.env.PATH,
  HOST: '127.0.0.1',
  PORT: String(port),
  DATABASE_URL: database.url,
  HOJREH_URL: origin,
  HOJREH_SECRET_KEY: randomBytes(32).toString('base64'),
  HOJREH_DATA_DIR: folder,
}
let server: ChildProcess | undefined
let log = ''

function launch(overrides: Record<string, string> = {}) {
  log = ''
  const child = spawn(process.execPath, [entry], { cwd: folder, env: { ...env, ...overrides } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => log += chunk)
  return child
}

async function start() {
  server = launch()
  for (let attempt = 0; attempt < 100; attempt++) {
    const ready = await fetch(`${origin}/api/ready`).catch(() => null)
    if (ready?.ok) return
    await new Promise(done => setTimeout(done, 100))
  }
  throw new Error(`The server did not get ready:\n${log}`)
}

async function stop() {
  if (!server || server.exitCode !== null) return
  const closed = once(server, 'exit')
  server.kill('SIGTERM')
  await closed
}

let cookie = ''
async function post(path: string, body: unknown, headers: Record<string, string> = { origin }) {
  const response = await fetch(origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null), setCookie: response.headers.get('set-cookie') ?? '' }
}
async function page(path: string, headers: Record<string, string> = {}) {
  const response = await fetch(origin + path, { headers, redirect: 'manual' })
  return { status: response.status, location: response.headers.get('location'), html: await response.text() }
}
/** What a person can read inside `<main>`, without scripts or the page's data. */
function mainText(html: string): string {
  const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? ''
  return main.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}
const operation = (name: string, input: unknown) => post(`/api/panel/operations/${name}`, input)

async function sql(query: string) {
  const client = new pg.Client({ connectionString: database.url })
  await client.connect()
  await client.query(query)
  await client.end()
}

const step = (name: string) => console.info(`✓ ${name}`)

try {
  const broken = launch({ HOJREH_SECRET_KEY: 'bad' })
  const [code] = await once(broken, 'exit')
  assert.equal(code, 1)
  assert.match(log, /HOJREH_SECRET_KEY must be/)
  step('a bad configuration stops the start')

  await start()
  assert.match(log, /applied \d{12}_foundation/)
  const token = /one-time token: (\S+)/.exec(log)?.[1]
  assert(token, 'the setup token is in the log')
  assert.deepEqual(await (await fetch(`${origin}/api/health`)).json(), { status: 'ok' })
  step('starts on an empty database and applies the migrations')

  assert.equal((await page('/')).location, '/fa')
  const persian = await page('/fa')
  assert.match(persian.html, /<html[^>]*lang="fa"[^>]*dir="rtl"|<html[^>]*dir="rtl"[^>]*lang="fa"/)
  assert.match(persian.html, /<html[^>]*data-mode="system"/)
  assert.match(persian.html, /--color-primary:#1a6b5c/)
  assert.match((await page('/fa', { cookie: 'hojreh-mode=dark' })).html, /<html[^>]*data-mode="dark"/)
  assert.match((await page('/en')).html, /<html[^>]*lang="en"/)
  assert.equal((await page('/de')).status, 404)
  assert.equal((await page('/en/nothing')).status, 404)
  assert.equal((await page('/panel')).location, '/panel/setup')
  step('serves the shop in both languages with the theme in the first response')

  const oddRequests: [method: string, path: string, status: number][] = [
    ['GET', '/robots.txt', 404],
    ['GET', '/fa/foo.bar', 404],
    ['GET', '/panel/nothing.x', 404],
    ['GET', '/media', 404],
    ['GET', '/media/none.png', 404],
    ['GET', `/media/${'a'.repeat(300)}.png`, 404],
    ['GET', '/_nuxt/none.js', 404],
    ['GET', '/__nuxt/none', 404],
    ['GET', '//evil.example', 404],
    ['GET', '/api/nothing', 404],
    ['GET', '/api', 404],
    ['POST', '/api/nothing', 404],
    ['POST', '/fa', 405],
    ['PUT', '/robots.txt', 405],
    ['HEAD', '/fa', 200],
    ['HEAD', '/api/health', 200],
    ['HEAD', '/api/ready', 200],
    ['HEAD', '/api/auth/session', 200],
  ]
  const wrong: string[] = []
  for (const [method, path, status] of oddRequests) {
    const response = await fetch(origin + path, { method, headers: { origin, accept: 'text/html' }, redirect: 'manual' })
    const text = await response.text()
    const name = `${method} ${path.slice(0, 40)}`
    if (response.status !== status) wrong.push(`${name}: ${response.status}, expected ${status}`)
    if (/node_modules|\.mjs:\d|TypeError/.test(text)) wrong.push(`${name}: shows a stack trace`)
  }
  if (log.includes('TypeError')) wrong.push('a TypeError is in the server log')
  assert.deepEqual(wrong, [])
  assert.match((await page('/robots.txt', { accept: 'text/html' })).html, /پیدا نشد/)
  assert.deepEqual(await (await fetch(`${origin}/api/nothing`)).json(), { error: { code: 'not_found', message: 'There is no such endpoint' } })
  step('answers unknown paths and methods with 404 or 405, and HEAD')

  const owner = { name: 'Owner', email: 'owner@example.com', password: randomBytes(12).toString('hex') }
  assert.equal((await post('/api/setup', { token, ...owner }, {})).status, 403)
  assert.equal((await post('/api/setup', { token, ...owner }, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await post('/api/setup', { token: 'wrong', ...owner })).status, 401)
  assert.equal((await post('/api/setup', { token, ...owner })).status, 200)
  assert.equal((await post('/api/setup', { token, ...owner, email: 'second@example.com' })).body.error.code, 'setup_closed')
  step('setup needs the token and the right origin, and closes after the owner')

  assert.equal((await operation('settings.get', {})).body.error.code, 'unauthenticated')
  assert.equal((await post('/api/auth/login', { ...owner, password: 'wrong' })).status, 401)
  const login = await post('/api/auth/login', owner)
  assert.equal(login.status, 200)
  assert.match(login.setCookie, /HttpOnly; SameSite=Lax/)
  cookie = login.setCookie.split(';')[0]!
  // Only the cookie, as when a browser opens the address directly: there is no Origin header.
  const panel = await page('/panel', { cookie })
  assert.equal(panel.status, 200)
  assert.match(mainText(panel.html), /پوسته.*ذخیره.*آخرین تغییرها.*staff\.create-first-owner/)
  await sql('alter table audit_log rename to audit_log_away')
  assert.match(mainText((await page('/panel', { cookie })).html), /مشکلی در سرور.*تلاش دوباره/)
  await sql('alter table audit_log_away rename to audit_log')
  step('signs in with an httpOnly cookie and opens the panel')

  const patch = {
    style: { palette: { brand: '#ffd400' } },
    variants: { header: { height: 'compact', menuButton: 'end' } },
    composition: { home: { sections: [{ id: 'about', type: 'rich-text', settings: { heading: { en: 'About this shop' } } }] } },
  }
  const draft = await operation('theme.update-draft', { patch, expectedRevision: 0 })
  assert.equal(draft.status, 200)
  assert(draft.body.result.colorAdjustments.length > 0)
  assert.doesNotMatch((await page('/en')).html, /#ffd400/)
  assert.deepEqual((await operation('theme.publish', { expectedRevision: 1 })).body, { result: { version: 1 } })
  const themed = await page('/en')
  assert.match(themed.html, /--color-primary:#ffd400/)
  assert.match(themed.html, /data-height="compact"/)
  assert.match(themed.html, /About this shop/)
  const audit = await operation('audit.list', {})
  assert.deepEqual(audit.body.result.map((row: { operation: string }) => row.operation).slice(0, 2), ['theme.publish', 'theme.update-draft'])
  assert(!JSON.stringify(audit.body).includes(owner.password))
  step('a theme change shows only after publishing, and is in the audit log')

  assert.equal((await operation('catalog.load-demo', {})).status, 200)
  const [sample] = (await operation('catalog.list-products', {})).body.result.products
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const upload = (headers: Record<string, string>) => fetch(`${origin}/api/panel/media?name=dot`, { method: 'POST', headers, body: png })
  assert.equal((await upload({ cookie, origin: 'https://evil.example' })).status, 403)
  const uploaded = await (await upload({ cookie, origin })).json() as { result: { files: { url: string }[] } }
  for (const url of [uploaded.result.files[0]!.url, sample.image.files.at(-1).url]) {
    const file = await fetch(origin + url)
    assert.deepEqual([file.status, file.headers.get('content-type')], [200, 'image/webp'])
  }
  step('processes uploaded images and loads the sample products')

  await stop()
  await start()
  assert.doesNotMatch(log, /applied|one-time token/)
  assert.match((await page('/en')).html, /--color-primary:#ffd400/)
  assert.equal((await operation('settings.get', {})).status, 200)
  step('restarts without migrating again, keeping the theme and the session')

  assert.equal((await post('/api/auth/logout', {})).status, 200)
  assert.equal((await operation('settings.get', {})).status, 401)
  step('signs out')
}
catch (error) {
  console.error(log)
  throw error
}
finally {
  await stop()
  await database.stop()
  rmSync(folder, { recursive: true, force: true })
}
