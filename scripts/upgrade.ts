import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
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

/** What must never change by itself, in a form that is the same in every version. */
async function remember({ origin, operation }: Shop) {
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
  const scopes = ['settings.read', 'theme.read', 'theme.write', 'catalog.read', 'catalog.write', 'media.read']
  token = (await shop.operation('connections.create-token', { name: 'Upgrade', scopes })).token
  let memory = await remember(shop)
  assert(memory.products.length > 5 && memory.files.length > 5)
  for (const path of ['/fa/products', '/en/product/ceramic-mug', '/panel/products', `/panel/products/${memory.products[0]!.ref}`, '/panel/categories', '/panel/media', '/panel/theme', '/panel/settings', '/panel/activity']) {
    if ((await fetch(shop.origin + path, { headers: { cookie } })).status === 404) absent.add(path)
  }
  const missing = new Set(absent)
  await check(shop, memory)
  absent.clear()
  step(`the earlier version has products, photos, a theme and an agent${missing.size ? `, but not yet ${[...missing].join(', ')}` : ''}`)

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
  await work(shop, 'Changed after the upgrade')
  memory = await remember(shop)
  const refusal = await first.start(versions.old).then(() => null, (error: Error) => error.message)
  if (refusal) {
    assert(options['may-refuse'] && /is too old for this database/.test(refusal), refusal)
    step('the earlier version is too old for the new database, and says so')
  }
  else {
    for (const path of missing) absent.add(path)
    await check(shop, memory)
    absent.clear()
    await work(shop, 'Changed after going back')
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
