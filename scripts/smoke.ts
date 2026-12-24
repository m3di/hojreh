import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client'
import pg from 'pg'
import { TestOAuthProvider } from '../tests/support/oauth-client.ts'
import { MERCHANT, startZarinpal } from '../tests/support/zarinpal.ts'
import { startPostgres } from './postgres.ts'

/**
 * Starts the built server on a new database and uses it over HTTP: setup, sign-in, a theme change and
 * its publication, an agent that signs in and does the same with an approval, a purchase that is paid at a local stand-in
 * for Zarinpal, then a restart. Run `npm run build` first.
 */
const entry = resolve(import.meta.dirname, '../.output/server/index.mjs')
assert(existsSync(entry), 'Run `npm run build` first')

const folder = mkdtempSync(join(tmpdir(), 'hojreh-smoke-'))
const database = await startPostgres(join(folder, 'postgres'), { keep: false })
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address() as AddressInfo
probe.close()

const bank = await startZarinpal()
const origin = `http://127.0.0.1:${port}`
const env = {
  PATH: process.env.PATH,
  HOST: '127.0.0.1',
  PORT: String(port),
  DATABASE_URL: database.url,
  HOJREH_URL: origin,
  HOJREH_SECRET_KEY: randomBytes(32).toString('base64'),
  HOJREH_DATA_DIR: folder,
  HOJREH_TEST_ZARINPAL_URL: bank.url,
  HOJREH_TEST_PAYMENTS: 'true',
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
  const broken = launch({ HOJREH_SECRET_KEY: 'bad', HOJREH_TEST_PAYMENTS: 'false' })
  const [code] = await once(broken, 'exit')
  assert.equal(code, 1)
  assert.match(log, /HOJREH_SECRET_KEY must be/)
  assert.match(log, /needs HOJREH_TEST_PAYMENTS=true/)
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
    ['GET', '/robots.txt', 200],
    ['HEAD', '/sitemap.xml', 200],
    ['GET', '/sitemap/x.xml', 404],
    ['GET', '/sitemap/99.xml', 404],
    ['GET', '/en/product/none', 404],
    ['GET', '/en/category/none', 404],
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
  assert.match((await page('/favicon.txt', { accept: 'text/html' })).html, /پیدا نشد/)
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

  const noindex = (html: string) => /<meta name="robots" content="noindex/.test(html)
  const own = (html: string) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]
  const shopPages: [path: string, shows: RegExp][] = [
    ['/en/products', /Ceramic mug/], ['/en/category/kitchen', /Mugs[\s\S]*Ceramic mug/], ['/en/product/ceramic-mug', /Ceramic mug[\s\S]*320,000/],
    ['/fa/products', /ماگ سرامیکی/], ['/fa/product/ماگ-سرامیکی', /۳۲۰٬۰۰۰/],
  ]
  for (const [path, shows] of shopPages) {
    const { status, html } = await page(encodeURI(path))
    assert.equal(status, 200, path)
    assert.match(mainText(html), shows)
    assert(!noindex(html), `${path} may be indexed`)
    assert.equal(own(html), origin + encodeURI(path))
    assert.match(html, /<link[^>]*hreflang="fa"[^>]*>/)
    assert.match(html, /application\/ld\+json/)
    assert.doesNotMatch(html, /"sellable"|"stock":/)
  }
  const cards = (await page(encodeURI('/fa/products'))).html
  assert.match(cards.replace(/<[^>]+>/g, ''), /از ۱۸۵٬۰۰۰/)
  assert.match((await page('/en/product/ceramic-mug')).html, /"@type":"Product"/)
  assert(noindex((await page('/en/products?available=1')).html) && noindex((await page('/en/search?q=mug')).html))
  assert.match(mainText((await page('/en/search?q=mug')).html), /Ceramic mug/)
  assert.doesNotMatch(mainText((await page('/en/products?max=1000000')).html), /Wall clock/)
  const packed = async (path: string, encoding: string) => (await fetch(origin + path, { headers: { 'accept-encoding': encoding } })).headers.get('content-encoding')
  assert.deepEqual([await packed('/en', 'gzip, br'), await packed('/en', 'identity'), await packed('/en', 'gzip;q=0'), await packed('/panel/login', 'gzip'), await packed('/en/nothing', 'gzip')], ['gzip', null, null, null, null])
  step('shows products, categories and search with prices, addresses and data for search engines')

  const all = (await operation('catalog.list-products', {})).body.result.products as { ref: string, title: { en: string } }[]
  const refOf = (title: string) => all.find(item => item.title.en === title)!.ref
  assert.equal((await operation('catalog.update-product', { product: refOf('Wall clock'), slug: { en: 'big-clock' } })).status, 200)
  const moved = await page('/en/product/wall-clock?utm_source=mail')
  assert.deepEqual([moved.status, moved.location], [301, '/en/product/big-clock?utm_source=mail'])
  assert.equal((await operation('catalog.update-product', { product: refOf('Notebook'), status: 'draft' })).status, 200)
  assert.equal((await page('/en/product/notebook')).status, 404)
  assert.match((await page('/robots.txt')).html, new RegExp(`Sitemap: ${origin}/sitemap.xml`))
  assert.match((await page('/sitemap.xml')).html, /sitemap\/0\.xml[\s\S]*sitemap\/1\.xml/)
  const listed = (await page('/sitemap/1.xml')).html
  assert(listed.includes('/en/product/big-clock') && listed.includes('<image:loc>') && !/notebook|wall-clock/.test(listed))
  for (const path of ['/en', '/en/products', '/en/search?q=notebook', '/api/storefront/products?language=en']) assert.doesNotMatch((await page(path)).html, /Notebook/)
  step('old addresses lead to new ones, and drafts stay out of pages, lists and the sitemap')

  const about = (await operation('pages.create', { title: { en: 'About us', fa: 'درباره‌ی ما' }, sections: [{ type: 'rich-text', settings: { body: { en: 'We make <b>mugs</b>.' } } }] })).body.result
  assert.equal((await operation('theme.set-links', { place: 'footer', links: [{ link: about.ref }, { link: refOf('Notebook') }] })).status, 200)
  assert.equal((await operation('theme.publish', {})).status, 200)
  assert.equal((await page('/en/page/about-us')).status, 404)
  assert.doesNotMatch((await page('/en')).html, /About us|page\/about-us/)
  assert.equal((await operation('pages.publish', { page: about.ref })).status, 200)
  const story = await page('/en/page/about-us')
  assert.match(mainText(story.html), /About us.*We make &lt;b&gt;mugs/)
  assert.match((await page('/en')).html, /<footer[\s\S]*href="\/en\/page\/about-us"/)
  assert.equal((await operation('pages.update', { page: about.ref, slug: { en: 'our-story' } })).status, 200)
  assert.equal((await operation('pages.publish', { page: about.ref })).status, 200)
  assert.equal((await page('/en/page/about-us?a=1')).location, '/en/page/our-story?a=1')
  assert.match((await page('/sitemap/0.xml')).html, /\/en\/page\/our-story/)
  step('the shop\'s own pages and the links to them appear when they are published')

  const scripts = (await page('/en')).html.match(/<(?:link|script)[^>]*(?:rel="modulepreload"|type="module" src)[^>]*>/g)!
  assert(scripts.length > 3 && scripts.every(tag => tag.includes('fetchpriority="low"')), 'scripts load after fonts and photos')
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
    { height: 'compact', menuButton: 'before-brand', menuLabel: false, categories: 'menu', sticky: true })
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
  for (const height of ['compact', 'regular', 'tall']) for (const menuButton of ['before-brand', 'after-brand', 'end', 'none']) for (const categories of ['menu', 'inline', 'strip']) {
    if (menuButton === 'none' && categories === 'menu') continue
    assert.equal((await operation('theme.set-header', { height, menuButton, categories })).status, 200)
    const header = /<header[\s\S]*?<\/header>/.exec((await page('/en', { cookie: previewCookie })).html)![0]
    const [brand, button, search] = [' brand"', 'aria-haspopup="dialog"', 'href="/en/search"'].map(part => header.indexOf(part)) as [number, number, number]
    const name = `${height} ${menuButton} ${categories}`
    assert(header.includes(`data-height="${height}"`) && brand > 0 && search > 0, name)
    assert({ 'before-brand': button > 0 && button < brand, 'after-brand': button > brand && button < search, 'end': button > search, 'none': button < 0 }[menuButton], name)
    assert.equal(header.includes('href="/en/category/home"'), categories !== 'menu', name)
  }
  await useTool('theme_set_header', { menuButton: 'before-brand', height: 'compact', categories: 'menu' })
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
  step('the agent changes the header in the draft, in every combination, and only its preview link shows it')

  const asking = await useTool('theme_publish')
  assert.equal(asking.status, 'pending')
  assert.equal((await useTool('approvals_approve', { reference: asking.reference })).error.code, 'not_available')
  assert(!menuFirst((await page('/en')).html))
  const approvalsPage = mainText((await page('/panel/approvals', { cookie })).html)
  assert(approvalsPage.includes(asking.reference) && approvalsPage.includes('before-brand'), 'the panel shows what would change')
  assert.equal((await operation('approvals.approve', { reference: asking.reference })).body.result.status, 'approved')
  assert(menuFirst((await page('/en')).html), 'the approved header is live')
  assert.equal((await useTool('approvals_get', { reference: asking.reference })).status, 'approved')
  assert.match(mainText((await page('/panel/activity', { cookie })).html), /approvals\.approve/)
  step('the header goes live after a person approves')

  const visitor = { cookie: '' }
  const visit = async (path: string, body?: unknown) => {
    const response = await fetch(origin + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: { cookie: visitor.cookie, origin, accept: 'text/html', ...body ? { 'content-type': 'application/json' } : {} },
      body: body ? JSON.stringify(body) : undefined,
    })
    const kept = response.headers.getSetCookie().map(item => item.split(';')[0]!)
    if (kept.some(item => item.startsWith('hojreh-basket='))) visitor.cookie = kept.join('; ')
    const text = await response.text()
    return { response, text, json: () => JSON.parse(text) }
  }
  assert.equal((await operation('drivers.configure', { kind: 'payment', id: 'zarinpal', enabled: true, patch: { merchantId: MERCHANT } })).status, 200)
  assert.equal((await operation('selling.update', { patch: { delivery: [{ id: 'post', name: { en: 'Post' }, price: 500_000 }] } })).status, 200)
  const mug = (await (await fetch(`${origin}/api/storefront/products?language=en&q=mug`)).json()).list.products[0]
  const product = (await (await fetch(`${origin}/api/storefront/products/${mug.slug}?language=en`)).json()).product
  const added = await visit('/api/storefront/basket/add', { language: 'en', variant: product.variants[0].ref, quantity: 2 })
  assert.match(added.response.headers.getSetCookie().find(item => item.startsWith('hojreh-basket='))!, /HttpOnly; SameSite=Lax/)
  const view = added.json()
  const basketPage = await visit('/en/basket')
  assert.match(mainText(basketPage.text), /Ceramic mug/)
  assert.deepEqual(['cache-control', 'x-robots-tag'].map(name => basketPage.response.headers.get(name)), ['private, no-store', 'noindex, nofollow'])
  assert.match(mainText((await visit('/en/checkout')).text), /Pay online \(Zarinpal\)/)
  const contact = { name: 'Sample Buyer', phone: '۰۹۱۲۳۴۵۶۷۸۹', country: 'IR', province: 'tehran', city: 'Tehran', address: 'Sample street 5', postalCode: '1234567891' }
  const purchase = { language: 'en', key: randomUUID(), contact, delivery: 'post', payment: 'zarinpal', expectedTotal: view.goods.amount + 500_000, fingerprint: view.fingerprint }
  const [placed, again] = (await Promise.all([visit('/api/storefront/checkout', purchase), visit('/api/storefront/checkout', purchase)])).map(answer => answer.json())
  assert(placed.number && placed.number === again.number, 'a double tap makes one order')
  const payAt = placed.payAt ?? again.payAt
  assert(payAt.startsWith(`${bank.url}/pg/StartPay/`))
  const address = `/en/order/${placed.number}?key=${placed.key}`
  const { callback } = bank.session(payAt)
  const forged = await visit(`${callback.slice(origin.length)}?Authority=${payAt.split('/').at(-1)}&Status=OK`)
  assert.deepEqual([forged.response.status, forged.response.headers.get('location')], [303, address])
  assert.match(mainText((await visit(address)).text), /Waiting for payment.*Only for testing/)
  assert.deepEqual((await visit('/api/storefront/checkout/find', { key: purchase.key })).json(), { order: { number: placed.number, key: placed.key } })
  const paidBack = await fetch(`${payAt}?choice=pay`, { redirect: 'manual' })
  assert.equal((await visit(paidBack.headers.get('location')!.slice(origin.length))).response.status, 303)
  const orderPage = await visit(address)
  assert.match(mainText(orderPage.text), /Your order is with us.*Paid/)
  assert.doesNotMatch(orderPage.text, /Sample street|1234567891|9123456789/)
  assert.equal((await visit(`/en/order/${placed.number}?key=wrong`)).response.status, 404)
  assert.deepEqual((await visit('/api/storefront/orders/find', { number: placed.number, phone: '0912 345 6789' })).json(), { number: placed.number, key: placed.key })
  const byForm = await fetch(`${origin}/api/storefront/orders/find`, {
    method: 'POST', redirect: 'manual', headers: { origin }, body: new URLSearchParams({ language: 'en', number: placed.number, phone: '09123456789' }),
  })
  assert.deepEqual([byForm.status, byForm.headers.get('location')], [303, address])
  assert.match(orderPage.text, new RegExp(`href="/fa/order/${placed.number}\\?key=${placed.key}"`))
  await sql('alter table order_events rename to away')
  assert.equal((await visit(address)).response.status, 500)
  await sql('alter table away rename to order_events')
  assert.match(log, new RegExp(`order/${placed.number}`), 'the failure is in the log')
  const seen = (await operation('orders.get', { order: placed.number })).body.result
  assert.deepEqual([seen.paymentState, seen.stock, seen.payments.length], ['paid', 'taken', 1])
  assert.equal((await operation('orders.ship', { order: placed.number, trackingCode: 'P-123' })).status, 200)
  for (const secret of [placed.key, MERCHANT, '9123456789', callback.split('/').at(-1)!]) assert(!log.includes(secret), 'the log holds nothing of the purchase')
  step('a visitor orders, pays at the bank and follows the order; a forged return changes nothing')

  await stop()
  await start()
  assert.match(mainText((await visit(address)).text), /on its way.*P-123/)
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
  await bank.stop()
  await database.stop()
  rmSync(folder, { recursive: true, force: true })
}
