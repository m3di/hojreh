import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import sharp from 'sharp'
import { buildCommit, installBuild, installImage, newSecretKey } from './installs.ts'
import type { Install } from './installs.ts'

/**
 * Fills a shop of an earlier version, upgrades it, goes back to the earlier version on the new database, upgrades again,
 * then restores a backup on a new server. After each step the data, the storefront, the panel and MCP are checked.
 *
 * npm run upgrade -- --from-commit 1fd78cb                          this folder's build, without Docker
 * npm run upgrade -- --from-image hojreh:previous --image hojreh:check   images, with compose.yaml and HTTPS
 *   --compose <file>   the earlier version's compose.yaml, which stays on the server while its image is upgraded
 *   --may-refuse       the earlier version is not the one right before, so it may be too old to go back to
 */
const { values: options } = parseArgs({ options: { 'from-commit': { type: 'string' }, 'from-image': { type: 'string' }, 'image': { type: 'string' }, 'compose': { type: 'string' }, 'may-refuse': { type: 'boolean', default: false } } })
const usesImages = Boolean(options['from-image'] && options.image)
assert(usesImages || options['from-commit'], 'Give --from-commit, or --from-image and --image')
// Caddy's own authority signs the certificate for localhost. This process talks to nothing else.
if (usesImages) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

const scratch = mkdtempSync(join(tmpdir(), 'hojreh-versions-'))
const install = (key: string, compose?: string) => usesImages ? installImage(key, compose) : installBuild(key)
const installs: Install[] = []
const step = (name: string) => console.info(`✓ ${name}`)
const secretKey = newSecretKey()
const owner = { name: 'Owner', email: 'owner@example.com', password: randomBytes(12).toString('hex') }
let [cookie, token] = ['', '']

/** Uses one shop as a person, a visitor and an agent. The sign-in and the agent's token must outlive every step. */
function use({ origin }: Install) {
  async function post(path: string, body: unknown) {
    const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie }, body: JSON.stringify(body) })
    const answer = await response.json().catch(() => null)
    assert.equal(response.status, 200, `${path}: ${JSON.stringify(answer)}`)
    return { answer, response }
  }
  const operation = async (name: string, input: unknown = {}) => (await post(`/api/panel/operations/${name}`, input)).answer.result
  async function page(path: string) {
    const response = await fetch(origin + path, { headers: { cookie } })
    const html = await response.text()
    assert.equal(response.status, 200, path)
    return html
  }
  async function agent<Result>(work: (tool: (name: string, input?: Record<string, unknown>) => Promise<any>) => Promise<Result>) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const client = new Client({ name: 'upgrade', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
    try {
      return await work(async (name, input = {}) => {
        const result = await client.callTool({ name, arguments: input })
        const text = (result.content as { text: string }[])[0]!.text
        assert(!result.isError, `${name}: ${text}`)
        return JSON.parse(text)
      })
    }
    finally {
      await client.close()
    }
  }
  return { origin, post, operation, page, agent }
}
type Shop = ReturnType<typeof use>

interface Listed { ref: string, title: unknown, status: string, price: unknown, stock: number, variants: number, image: { files: { url: string }[] } | null }

/** Orders that a visitor placed: one that waits for its transfer and holds goods, and one that is paid. */
const placed: { number: string, key: string }[] = []
/** Whether the version that runs now can take orders. An earlier one may not. */
const sells = async ({ origin }: Shop) => (await fetch(`${origin}/api/storefront/basket?language=en`)).status !== 404

/** Buys as a visitor would, by bank transfer: no provider is needed, and the goods are held at once. */
async function placeOrders(shop: Shop) {
  const { origin, operation } = shop
  await operation('drivers.configure', { kind: 'payment', id: 'manual-transfer', enabled: true, patch: { holder: 'Sample Shop', card: '6037990000000006' } })
  await operation('selling.update', { patch: { delivery: [{ id: 'post', name: { en: 'Post' }, price: 500_000 }] } })
  const [mug] = (await (await fetch(`${origin}/api/storefront/products?language=en&q=mug`)).json()).list.products
  const { product } = await (await fetch(`${origin}/api/storefront/products/${mug.slug}?language=en`)).json()
  const contact = { name: 'Sample Buyer', phone: '09123456789', country: 'IR', province: 'tehran', city: 'Tehran', address: 'Sample street 5', postalCode: '1234567891' }
  for (let count = 0; count < 2; count++) {
    let basket = ''
    const visit = async (path: string, body: unknown) => {
      const response = await fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'cookie': basket }, body: JSON.stringify(body) })
      const text = await response.text()
      assert.equal(response.status, 200, `${path}: ${text}`)
      basket = response.headers.getSetCookie().map(item => item.split(';')[0]!).join('; ') || basket
      return JSON.parse(text)
    }
    const view = await visit('/api/storefront/basket/add', { language: 'en', variant: product.variants[0].ref, quantity: 2 })
    const { number, key } = await visit('/api/storefront/checkout', {
      language: 'en', key: randomUUID(), contact, delivery: 'post', payment: 'manual-transfer', expectedTotal: view.goods.amount + 500_000, fingerprint: view.fingerprint,
    })
    placed.push({ number, key })
  }
  await operation('orders.confirm-transfer', { order: placed[1]!.number })
  const states = await Promise.all(placed.map(({ number }) => operation('orders.get', { order: number })))
  assert.deepEqual(states.map(({ paymentState, stock }) => [paymentState, stock]), [['pending', 'held'], ['paid', 'taken']])
}

interface Order {
  paymentState: string
  fulfilment: string
  attention: string[]
  stock: string
  total: number
  paid: number
  items: { variant: string, quantity: number, total: number }[]
  payments: { driver: string, amount: number, state: string, transactionId: string | null }[]
}

/** The orders with their payments, what is held of their goods, and the links that customers have. */
async function rememberOrders({ operation, page }: Shop) {
  return Promise.all(placed.map(async ({ number, key }) => {
    const { paymentState, fulfilment, attention, stock, total, paid, items, payments } = await operation('orders.get', { order: number }) as Order
    const { pathname, search } = new URL((await operation('orders.get-link', { order: number })).url)
    assert.equal(new URLSearchParams(search).get('key'), key, 'the customer\'s link is still the same')
    assert((await page(pathname + search)).includes(number), 'and opens the order')
    const { product } = (await operation('orders.get', { order: number })).items[0]
    const { variants } = await operation('catalog.get-product', { product }) as { variants: { ref: string, stock: number, held?: number }[] }
    return {
      number, paymentState, fulfilment, attention, stock, total, paid,
      items: items.map(({ variant, quantity, total }) => ({ variant, quantity, total })),
      payments: payments.map(({ driver, amount, state, transactionId }) => ({ driver, amount, state, transactionId })),
      // The first version with orders does not show what is held: it has to be what the waiting order needs.
      goods: variants.map(({ ref, stock, held = ref === items[0]!.variant ? 2 : 0 }) => ({ ref, stock, held })),
    }
  }))
}

/** What must never change by itself, in a form that is the same in every version. */
async function remember(shop: Shop) {
  const { origin, operation } = shop
  const { products } = await operation('catalog.list-products') as { products: Listed[] }
  const { categories } = await operation('catalog.list-categories')
  const { items } = await operation('media.list', { limit: 100 }) as { items: { ref: string, files: { url: string }[] }[] }
  const files = await Promise.all(items.map(async ({ ref, files }) => {
    const response = await fetch(origin + files.at(-1)!.url)
    assert.equal(response.status, 200, ref)
    return [ref, createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')]
  }))
  return {
    products: products.map(({ ref, title, status, price, stock, variants, image }) => ({ ref, title, status, price, stock, variants, image: image?.files.at(-1)?.url })),
    categories: (categories as { ref: string, name: unknown }[]).map(({ ref, name }) => ({ ref, name })),
    files,
    name: (await operation('settings.get')).doc.name,
    themes: ((await operation('theme.list-versions')) as { versions?: unknown[] }).versions?.length ?? null,
    // Null where a version knows no orders yet.
    orders: await sells(shop) ? await rememberOrders(shop) : null,
    changes: (await operation('audit.list', { limit: 100 }) as { id: string }[]).length,
  }
}
type Memory = Awaited<ReturnType<typeof remember>>

/** Pages that the earlier version does not have. */
const absent = new Set<string>()

/** Everything still works, and holds what is remembered. `changes` may have grown. */
async function check(shop: Shop, memory: Memory) {
  const { changes, ...rest } = await remember(shop)
  const { changes: before, ...expected } = memory
  if (rest.orders === null || expected.orders === null) rest.orders = expected.orders = null
  assert.deepEqual(rest, expected)
  assert(changes >= before)
  const home = await shop.page('/en')
  assert.match(home, /--color-primary:#7a1f3d/)
  assert.match(home, /Written before the upgrade/)
  const pages: [path: string, shows: RegExp][] = [
    ['/fa/products', /ماگ سرامیکی/], ['/en/product/ceramic-mug', /Ceramic mug/],
    ...['', '/products', `/products/${memory.products[0]!.ref}`, '/categories', '/media', '/theme', '/settings', '/connections', '/activity']
      .map((path): [string, RegExp] => [`/panel${path}`, /^(?![\s\S]*(?:تلاش دوباره|Try again))/]),
  ]
  for (const [path, shows] of pages) if (!absent.has(path)) assert.match(await shop.page(path), shows, path)
  await shop.agent(async (tool) => {
    const { products } = await tool('catalog_list_products') as { products: Listed[] }
    assert.deepEqual(products.map(({ ref, stock }) => [ref, stock]), memory.products.map(({ ref, stock }) => [ref, stock]))
    assert.equal((await tool('theme_get_draft')).revision > 0, true)
  })
}

/** Writes of an ordinary day, by a person and by an agent. */
async function work(shop: Shop, title: string) {
  const { products } = await shop.operation('catalog.list-products') as { products: Listed[] }
  const { variants } = await shop.operation('catalog.get-product', { product: products[0]!.ref })
  await shop.operation('catalog.adjust-stock', { items: [{ variant: variants[0].ref, change: 3 }], reason: 'received' })
  await shop.agent(tool => tool('catalog_update_product', { product: products[1]!.ref, title: { en: title } }))
}

/** Sends a photo as an agent does, through whatever stands in front of the shop, which must let large ones pass. */
async function upload(shop: Shop, install: Install) {
  const noise = sharp({ create: { width: 1600, height: 1300, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 60 } } })
  const photo = await noise.png({ compressionLevel: 0 }).toBuffer()
  assert(photo.length > 5.5 * 1024 * 1024, 'larger than what other addresses accept')
  const { uploads: [{ url }] } = await shop.agent(tool => tool('media_request_upload', { files: [{ filename: 'large.png', alt: { en: 'Sent by an agent' } }] }))
  const key = new URL(url).searchParams.get('key')!
  assert(key.length > 40)
  const send = (address: string) => fetch(address, { method: 'PUT', body: new Uint8Array(photo) })
  const answer = await send(url)
  const said = await answer.text()
  assert.equal(answer.status, 200, said)
  const { ref } = JSON.parse(said).result
  // Used up, so the same address is refused, which is where a key could get into a log.
  assert.equal((await send(url)).status, 409)
  // The proxy takes less at other addresses, so the first one really got past a limit.
  const elsewhere = await fetch(`${shop.origin}/api/panel/operations/media.list`, { method: 'POST', headers: { 'content-type': 'application/json', 'origin': shop.origin, cookie }, body: new Uint8Array(photo) }).catch(() => null)
  assert(!usesImages || !elsewhere || elsewhere.status === 413, `${elsewhere?.status}`)
  const { items } = await shop.operation('media.list', { limit: 100 }) as { items: { ref: string, width: number, files: { url: string }[] }[] }
  const stored = items.find(item => item.ref === ref)
  assert.equal(stored?.width, 1600)
  for (const file of stored.files) {
    const shown = await fetch(shop.origin + file.url)
    assert.equal(shown.status, 200, file.url)
    assert.match(shown.headers.get('content-type')!, /^image\//)
    assert((await shown.arrayBuffer()).byteLength > 1000)
  }
  for (const log of [install.log(), install.proxyLog()]) assert(!log.includes(key), 'the key of an upload is in a log')
}

try {
  const versions = usesImages
    ? { old: options['from-image']!, now: options.image! }
    : { old: buildCommit(options['from-commit']!, join(scratch, 'old')), now: resolve(import.meta.dirname, '..') }
  assert(usesImages || existsSync(join(versions.now, '.output/server/index.mjs')), 'Run `npm run build` first')

  const first = await install(secretKey, options.compose)
  installs.push(first)
  const shop = use(first)
  await first.start(versions.old)
  await shop.post('/api/setup', { token: /one-time token: (\S+)/.exec(first.log())?.[1], ...owner })
  cookie = (await shop.post('/api/auth/login', owner)).response.headers.get('set-cookie')!.split(';')[0]!
  await shop.operation('catalog.load-demo')
  await shop.operation('settings.update', { patch: { name: { en: 'Upgraded shop' } } })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  assert.equal((await fetch(`${shop.origin}/api/panel/media?name=dot`, { method: 'POST', headers: { cookie, origin: shop.origin }, body: png })).status, 200)
  await shop.operation('theme.update-draft', {
    patch: {
      style: { palette: { brand: '#7a1f3d' } },
      composition: { home: { sections: [{ id: 'about', type: 'rich-text', settings: { heading: { en: 'Written before the upgrade' } } }] } },
    },
  })
  await shop.operation('theme.publish')
  const scopes = ['settings.read', 'theme.read', 'theme.write', 'catalog.read', 'catalog.write', 'media.read', 'media.write']
  token = (await shop.operation('connections.create-token', { name: 'Upgrade', scopes })).token
  const soldBefore = await sells(shop)
  if (soldBefore) await placeOrders(shop)
  let memory = await remember(shop)
  assert(memory.products.length > 5 && memory.files.length > 5)
  for (const path of ['/fa/products', '/en/product/ceramic-mug', '/panel/products', `/panel/products/${memory.products[0]!.ref}`, '/panel/categories', '/panel/media', '/panel/theme', '/panel/settings', '/panel/activity']) {
    if ((await fetch(shop.origin + path, { headers: { cookie } })).status === 404) absent.add(path)
  }
  const missing = new Set(absent)
  await check(shop, memory)
  absent.clear()
  step(`the earlier version has products, photos, a theme, an agent${soldBefore ? ' and orders' : ', but no orders'}${missing.size ? `, and not yet ${[...missing].join(', ')}` : ''}`)

  await first.start(versions.now)
  // Nothing to do when both have the same database.
  const migrated = /\[db\] applied (.+)/.exec(first.log())?.[1]
  assert.equal(/\[backup\] saved the shop as \S+-upgrade, from version \S+ to \d/.test(first.log()), Boolean(migrated), 'a backup before migrating, and only then')
  await check(shop, memory)
  assert.equal((await shop.agent(tool => tool('system_get_version'))).newer, null)
  step(`after the upgrade everything is there${migrated ? `, with ${migrated}` : ''}`)

  // What the earlier version does not know, so that it meets such rows.
  const page = await shop.operation('pages.create', { title: { en: 'About', fa: 'درباره' }, sections: [] })
  await shop.operation('pages.publish', { page: page.ref })
  await shop.operation('settings.update', { patch: { contact: { hours: { en: '10 to 20' }, social: { telegram: '@sample' } } } })
  await work(shop, 'Changed after the upgrade')
  await upload(shop, first)
  step('an agent sends a photo of more than 5 MB, and its key is in no log')
  if (!soldBefore) {
    await placeOrders(shop)
    step('orders can be placed after the upgrade')
  }
  const { doc: { delivery } } = await shop.operation('selling.get')
  await shop.operation('selling.update', { patch: { delivery: [...delivery, { id: 'freight', name: { en: 'Freight' }, priceType: 'collect' }] } })
  // Switched off, so that nothing here ever writes to the real Telegram.
  await shop.operation('drivers.configure', { kind: 'messaging', id: 'telegram', enabled: false, patch: { token: '123456789:AAFakeTokenOnlyForTests_abcdefghijk' } })
  await first.sql('insert into alert_recipients (driver, address, target, name, language, kinds) values (\'telegram\', \'42\', \'person\', \'Sample\', \'en\', \'{order}\')')
  memory = await remember(shop)
  assert.equal(memory.orders?.length, 2)
  const refusal = await first.start(versions.old).then(() => null, (error: Error) => error.message)
  if (refusal) {
    assert(options['may-refuse'] && /is too old for this database/.test(refusal), refusal)
    step('the earlier version is too old for the new database, and says so')
  }
  else {
    for (const path of missing) absent.add(path)
    await first.sql('insert into jobs (type, key, payload) values (\'alert.deliver\', \'order:1\', \'{"event":"order:1","kinds":["order"],"data":{"order":1},"at":"2026-12-25T00:00:00Z"}\')')
    await check(shop, memory)
    absent.clear()
    await work(shop, 'Changed after going back')
    if (soldBefore) {
      // Its worker looks every five seconds. A job that it does not know must neither stay for good nor stop the others.
      // Versions that could not sell have no worker, so there it waits for the next upgrade.
      await new Promise(done => setTimeout(done, 6000))
      await first.sql('do $$ begin if exists (select from jobs where type = \'alert.deliver\') then raise exception \'a job of the newer version is left\'; end if; end $$')
    }
    memory = await remember(shop)
    step('the earlier version runs on the new database, reads and writes')
  }

  await first.start(versions.now)
  assert.doesNotMatch(first.log(), /\[db\] applied|\[backup\]/)
  await check(shop, memory)
  assert.match(await shop.page('/en/page/about'), /About/)
  step('upgrading again finds everything, also what was made in between')

  // A version from the future took something away that this one needs.
  await first.stop()
  await first.sql('create table was as select * from app_version; update app_version set oldest = \'99.0.0\', current = \'99.1.0\'')
  assert.match(first.refused(versions.now), /is too old for this database, which needs 99\.0\.0 or newer[\s\S]*HOJREH_VERSION in \.env to 99\.1\.0/)
  await first.sql('delete from app_version; insert into app_version select * from was; drop table was')
  await first.start(versions.now)
  await check(shop, memory)
  step('a version that is too old for the database does not start, and changes nothing')

  const saved = first.hojreh(versions.now, ['backup'])
  assert.equal(saved.code, 0, saved.said)
  const name = /Saved (\S+-manual)/.exec(saved.said)![1]!
  const tar = join(scratch, 'shop.tar')
  const exported = first.hojreh(versions.now, ['export', name], { output: tar })
  assert.equal(exported.code, 0, exported.said)
  await work(shop, 'Changed after the backup')
  const running = first.hojreh(versions.now, ['restore', name, '--replace'])
  assert.match(running.said, /Stop the shop first/)
  assert.equal(running.code, 1)
  await first.stop()
  assert.match(first.hojreh(versions.now, ['restore', name]).said, /Add --replace/)
  const replaced = first.hojreh(versions.now, ['restore', name, '--replace'])
  assert.equal(replaced.code, 0, replaced.said)
  assert.match(replaced.said, /saved as \S+-restore/)
  await first.start(versions.now)
  await check(shop, memory)
  await first.stop()
  step(`a backup (${Math.ceil(statSync(tar).size / 1024)} KB) is taken while the shop runs, and replaces a changed shop`)

  const wrong = await install(newSecretKey())
  installs.push(wrong)
  assert.match(wrong.hojreh(versions.now, ['restore', '-'], { input: tar }).said, /HOJREH_SECRET_KEY is not the key/)
  await wrong.remove()
  const second = await install(secretKey)
  installs.push(second)
  const restored = second.hojreh(versions.now, ['restore', '-'], { input: tar })
  assert.equal(restored.code, 0, restored.said)
  await second.start(versions.now)
  const moved = use(second)
  if (usesImages) assert.equal((await fetch(second.origin)).headers.get('strict-transport-security'), 'max-age=86400', 'from this compose.yaml')
  if (second.origin !== first.origin) {
    // A token belongs to the address of the shop. In a test without Docker that one has another port.
    token = (await moved.operation('connections.create-token', { name: 'Moved', scopes })).token
  }
  await check(moved, memory)
  assert.match(await moved.page('/en/page/about'), /About/)
  step('the backup makes the same shop on a new server, with its key and with no other')
}
finally {
  for (const each of installs) await each.remove()
  rmSync(scratch, { recursive: true, force: true })
}
