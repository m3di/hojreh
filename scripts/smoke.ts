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
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import pg from 'pg'
import { TestOAuthProvider } from '../tests/support/oauth-client.ts'
import { startPostgres } from './postgres.ts'

/**
 * Starts the built server on a new database and uses it over HTTP: setup, sign-in, a theme change and
 * its publication, an agent that signs in and does the same with an approval, then a restart. Run `npm run build` first.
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
  assert.match(mainText(panel.html), /قدم\u200Cهای نخست.*آخرین تغییرها.*راه\u200Cاندازی فروشگاه/)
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

  const product = await operation('catalog.get-product', { product: sample.ref })
  const { result } = product.body
  const saved = await operation('catalog.save-product', { product: sample.ref, expectedRevision: result.revision, title: { en: 'Renamed' } })
  assert.equal(saved.body.result.title.en, 'Renamed')
  const late = await operation('catalog.save-product', { product: sample.ref, expectedRevision: result.revision, title: { en: 'Late' } })
  assert.deepEqual([late.status, late.body.error.details.reason], [409, 'stale_revision'])
  const pages = [
    '', '/products', '/products/new', `/products/${sample.ref}`, '/products/prices', '/categories', '/categories/new', '/stock', '/media', '/theme', '/theme/style',
    '/theme/layout', '/theme/home', '/theme/home/about', '/theme/home/new?type=rich-text', '/theme/versions', '/settings', '/staff', '/drivers', '/account',
    '/approvals', '/connections', '/activity',
  ]
  for (const language of ['fa', 'en']) {
    for (const path of pages) {
      const { status, html } = await page(`/panel${path}`, { cookie: `${cookie}; hojreh-panel-language=${language}` })
      assert.equal(status, 200, path)
      // A key instead of its text, a value that is not there, or the message of a page that could not load.
      assert.doesNotMatch(mainText(html), /\b(?:panel|errors)\.[a-z]+\.|undefined|NaN|\[object|تلاش دوباره|Try again/, `${language} ${path}`)
    }
  }
  step('every page of the panel opens in both languages, and a product is saved without losing changes')

  const helper = { name: 'Helper', email: 'helper@example.com', password: randomBytes(12).toString('hex') }
  const { id } = (await operation('staff.create', { ...helper, role: 'editor' })).body.result
  const mine = cookie
  const signIn = async (password: string) => {
    // Another browser: signing in ends the session whose cookie comes along.
    cookie = ''
    const response = await post('/api/auth/login', { email: helper.email, password })
    if (response.status === 200) cookie = response.setCookie.split(';')[0]!
    return response.status
  }
  assert.equal(await signIn(helper.password), 200)
  assert.equal((await operation('staff.update', { staff: id, role: 'owner' })).status, 403)
  assert.equal((await operation('drivers.list', {})).status, 403)
  const next = randomBytes(12).toString('hex')
  assert.equal((await operation('account.change-password', { current: helper.password, next })).status, 200)
  assert.deepEqual([await signIn(helper.password), await signIn(next)], [401, 200])
  const theirs = cookie
  cookie = mine
  assert.equal((await operation('staff.set-disabled', { staff: id, disabled: true })).status, 200)
  cookie = theirs
  assert.equal((await operation('settings.get', {})).status, 401)
  cookie = mine
  for (const secret of [helper.password, next]) assert(!log.includes(secret))
  step('a new person signs in, changes the password, gains no rights and is out once the account is closed')

  const provider = new TestOAuthProvider()
  const agentTransport = () => new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider })
  const signingIn = agentTransport()
  await assert.rejects(new Client({ name: 'smoke', version: '1' }).connect(signingIn), UnauthorizedError)
  const consent = provider.asked!.pathname + provider.asked!.search
  assert.match((await page(consent)).location!, /^\/panel\/login\?next=/)
  assert.match(mainText((await page(consent, { cookie })).html), /Test agent.*localhost:7777/)
  const request = Object.fromEntries(provider.asked!.searchParams)
  const asked = await (await fetch(`${origin}/api/panel/connect${provider.asked!.search}`, { headers: { cookie } })).json()
  const scopes = asked.scopes.filter((item: { asked: boolean }) => item.asked).map((item: { scope: string }) => item.scope)
  assert.equal((await post('/api/panel/connect', { request, scopes }, { origin: 'https://evil.example' })).status, 403)
  const agreed = await post('/api/panel/connect', { request, scopes })
  assert.equal(agreed.status, 200)
  await signingIn.finishAuth(new URL(agreed.body.redirectTo).searchParams)
  const agent = new Client({ name: 'smoke', version: '1' }, { versionNegotiation: { mode: 'auto' } })
  await agent.connect(agentTransport())
  const useTool = async (name: string, input: Record<string, unknown> = {}) => {
    const result = await agent.callTool({ name, arguments: input })
    return JSON.parse((result.content as { text: string }[])[0]!.text)
  }
  step('an agent signs in through OAuth, after a person agrees in the panel')

  assert.deepEqual((await useTool('theme_set_header', { menuButton: 'before-brand', height: 'compact' })).header,
    { height: 'compact', menuButton: 'before-brand', categories: 'menu', sticky: true })
  await useTool('theme_add_section', { page: 'home', type: 'rich-text', settings: { heading: { en: 'Only in the draft' } } })
  const { url: previewUrl } = await useTool('theme_preview', { language: 'en' })
  const menuFirst = (html: string) => /<header[^>]*data-menu="before-brand"/.test(html)
  const previewSecret = new URL(previewUrl).searchParams.get('preview')!
  const link = await fetch(previewUrl, { redirect: 'manual' })
  assert.deepEqual([link.status, link.headers.get('location')], [302, '/en'])
  const previewCookie = link.headers.get('set-cookie')!.split(';')[0]!
  const opened = await fetch(`${origin}/en`, { headers: { cookie: previewCookie } })
  assert.equal(opened.headers.get('cache-control'), 'private, no-store')
  assert.match(opened.headers.get('x-robots-tag')!, /noindex/)
  const previewHtml = await opened.text()
  assert(menuFirst(previewHtml), 'the preview has the menu button first')
  assert.match(previewHtml, /Preview: this is the draft/)
  assert.match(previewHtml, /Only in the draft/)
  const browsing = (await page('/en', { cookie: previewCookie })).html
  assert(menuFirst(browsing) && browsing.includes('Only in the draft'), 'the preview stays while browsing')
  const live = (await page('/en')).html
  assert(!menuFirst(live) && !live.includes('Only in the draft'), 'visitors do not see the draft')
  assert.equal((await fetch(`${origin}/en?preview=wrong`)).status, 410)
  for (const path of ['/en/nothing', '/media/none.png', '/api/nothing', '/robots.txt', '/panel/nothing', '//evil.example', '/%zz']) {
    const headers = { accept: 'text/html', cookie: previewCookie }
    const away = (await fetch(`${origin}${path}?a=1&preview=${previewSecret}`, { headers, redirect: 'manual' })).headers.get('location')
    assert(!away || /^\/(?![/\\])/.test(away), `${path} leads to ${away}`)
    await page(`${path}?preview=${previewSecret}x`)
  }
  assert(!log.includes(previewSecret), 'the preview token stays out of the log')
  step('the agent changes the header in the draft, and only its preview link shows it')

  const asking = await useTool('theme_publish')
  assert.equal(asking.status, 'pending')
  assert.equal((await useTool('approvals_approve', { reference: asking.reference })).error.code, 'not_available')
  assert(!menuFirst((await page('/en')).html))
  const approvalsPage = mainText((await page('/panel/approvals', { cookie })).html)
  assert(approvalsPage.includes(asking.reference) && approvalsPage.includes('پیش از نام فروشگاه'), 'the panel shows what would change')
  assert.equal((await operation('approvals.approve', { reference: asking.reference })).body.result.status, 'approved')
  assert(menuFirst((await page('/en')).html), 'the approved header is live')
  assert.equal((await useTool('approvals_get', { reference: asking.reference })).status, 'approved')
  assert.match(mainText((await page('/panel/activity', { cookie })).html), /تأیید درخواست/)
  step('the header goes live after a person approves')

  await stop()
  await start()
  assert((await useTool('theme_get_draft')).revision > 0, 'the agent goes on after a restart')
  assert.doesNotMatch(log, /applied|one-time token/)
  assert.match((await page('/en')).html, /--color-primary:#ffd400/)
  assert.equal((await operation('settings.get', {})).status, 200)
  step('restarts without migrating again, keeping the theme and the session')

  const { connections } = (await operation('connections.list', {})).body.result
  assert.match(mainText((await page('/panel/connections', { cookie })).html), /Test agent/)
  assert.equal((await operation('connections.revoke', { reference: connections[0].reference })).status, 200)
  await assert.rejects(useTool('theme_get_draft'))
  assert.equal((await fetch(previewUrl)).status, 410)
  for (const secret of [provider.saved!.access_token, provider.saved!.refresh_token!, agreed.body.redirectTo]) assert(!log.includes(secret))
  step('ending the connection stops the agent and its preview at once')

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
