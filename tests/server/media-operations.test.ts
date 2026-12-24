import { rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { eq } from 'drizzle-orm'
import { createApp, createRouter, toNodeListener } from 'h3'
import type pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Database } from '../../server/db/client'
import handler from '../../server/api/panel/media.post'
import { createSession } from '../../server/auth/sessions'
import { auditLog, media, staff } from '../../server/db/schema'
import { createCategory } from '../../server/operations/catalog/categories'
import { createProduct, getProduct, updateProduct } from '../../server/operations/catalog/products'
import { VISITOR } from '../../server/operations/actor'
import { deleteMedia, getMedia, importMedia, listMedia, mediaOperations, updateMedia, uploadMedia } from '../../server/operations/media'
import { isPublicAddress, openPublicUrl } from '../../server/operations/media/download'
import type { Network } from '../../server/operations/media/download'
import { createSlots } from '../../server/operations/media/slots'
import { mediaStorage } from '../../server/operations/media/storage'
import { limitRequest } from '../../server/request-limits'
import { removeUnfinishedFiles } from '../../server/drivers/storage/local'
import type { RunOperation } from '../../server/operations/runner'
import { publishTheme, restoreTheme, updateThemeDraft } from '../../server/operations/theme'
import { EDITOR, mcpActor, OWNER, testDatabase } from '../support/database'
import { storedFiles, uploadsDir } from '../support/uploads'

const services = vi.hoisted(() => ({}) as { db: Database, run: RunOperation })
const disk = vi.hoisted(() => ({ free: null as number | null }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, statfs: async (path: string) => disk.free === null ? real.statfs(path) : { bavail: disk.free, bsize: 1 } }
})
vi.mock('../../server/runtime', async () => ({
  ...(await import('../support/uploads')).runtime,
  getDb: () => services.db,
  runOperation: (...args: Parameters<RunOperation>) => services.run(...args),
}))

let pool: pg.Pool
let db: Database
let run: RunOperation
beforeAll(async () => {
  ({ pool, db, run } = await testDatabase())
  Object.assign(services, { db, run })
})
afterAll(() => pool.end())

const plain = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } })
const upload = (data: Buffer | Readable, more: object = {}) =>
  run(uploadMedia, { file: Buffer.isBuffer(data) ? Readable.from([data]) : data, ...more }, EDITOR)
const image = async (width = 400, height = 300) => (await upload(await plain(width, height).png().toBuffer())).ref

const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  const header = Buffer.alloc(8)
  header.writeUInt32BE(body.length + 8)
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, body])
}
const numbers = (...values: number[]) => Buffer.concat(values.map((value) => {
  const data = Buffer.alloc(4)
  data.writeInt32BE(value)
  return data
}))
const SECRETS = ['+35.6892+051.3890/', 'com.apple.quicktime.location.ISO6709', 'Leila phone', 'GPS 35.70 51.40']
const text = (value: string) => Buffer.from(value, 'latin1')
const picture = Buffer.alloc(4000, 'picture data ')
const telemetry = Buffer.concat([text(SECRETS[3]!), Buffer.alloc(85, 1)])
const upright = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000]
/** Location as phones write it: ©xyz, and Apple's keys with their values. */
const places = () => [
  box('udta', box('\u00A9xyz', numbers(0x001215C7), text(SECRETS[0]!)), box('\u00A9mod', text(SECRETS[2]!))),
  box('meta', box('keys', numbers(0, 1), box('mdta', text(SECRETS[1]!))), box('ilst', text(SECRETS[0]!))),
]
const track = (handler: string, id: number, matrix: number[], table: Buffer, ...more: Buffer[]) => box('trak',
  box('tkhd', numbers(0, 0x65123456, 0x65123456, id, 0, 0, 0, 0, 0, 0, ...matrix, 1920 * 65536, 1080 * 65536)),
  box('mdia', box('mdhd', numbers(0, 0x65123456, 0x65123456, 1000, 12_500, 0)), box('hdlr', numbers(0, 0), text(handler), Buffer.alloc(13)), box('minf', box('stbl', table))),
  ...more)
/** Two chunks with one sample each. */
const samples = (...chunks: [position: number, length: number][]) => Buffer.concat([
  box('stsc', numbers(0, 1, 1, 1, 1)), box('stsz', numbers(0, 0, chunks.length, ...chunks.map(chunk => chunk[1]))),
  box('stco', numbers(0, chunks.length, ...chunks.map(chunk => chunk[0]))),
])
/** An MP4 with the structure of a real one: 12.5 seconds, 1920 by 1080, by default on its side. */
const mp4 = (matrix = [0, 65536, 0, -65536, 0, 0, 0, 0, 0x40000000], secret = false) => {
  const ftyp = box('ftyp', text('isom\0\0\0\0isommp42'))
  const start = ftyp.length + 8
  return Buffer.concat([
    ftyp,
    box('mdat', picture, telemetry, picture),
    box('moov',
      box('mvhd', numbers(0, 0x65123456, 0x65123456, 1000, 12_500), Buffer.alloc(80)),
      track('vide', 1, matrix, samples([start, picture.length], [start + picture.length + telemetry.length, picture.length]), ...secret ? places() : []),
      ...secret ? [track('meta', 2, upright, samples([start + picture.length, telemetry.length])), ...places()] : []),
    ...secret ? [box('uuid', Buffer.alloc(16, 7), text(SECRETS[2]!)), box('meta', text(SECRETS[1]!))] : [],
  ])
}

const element = (id: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  const name = Buffer.from(id.toString(16).padStart(id > 0xFFFFFF ? 8 : id > 0xFFFF ? 6 : id > 0xFF ? 4 : 2, '0'), 'hex')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(0x10000000 + body.length)
  return Buffer.concat([name, length, body])
}
const OPEN = Buffer.from([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF])
/** As a recorder in a browser writes it: segment and clusters without a length. */
const webm = ({ trackType = 1, secret = false } = {}) => Buffer.concat([
  element(0x1A45DFA3, element(0x4282, text('webm'))),
  Buffer.from('18538067', 'hex'), OPEN,
  element(0x1549A966, element(0x2AD7B1, numbers(1_000_000)), ...secret ? [element(0x7BA9, text(SECRETS[2]!)), element(0x4461, numbers(1, 2))] : []),
  element(0x1654AE6B, element(0xAE, element(0x83, Buffer.from([trackType])), ...secret ? [element(0x536E, text(SECRETS[2]!))] : [])),
  ...secret ? [element(0x1254C367, text(SECRETS[0]!)), element(0x1941A469, text(SECRETS[1]!))] : [],
  Buffer.from('1f43b675', 'hex'), OPEN, element(0xE7, numbers(0)), element(0xA3, picture),
  Buffer.from('1f43b675', 'hex'), OPEN, element(0xE7, numbers(1)), element(0xA3, picture),
  ...secret ? [element(0x1254C367, text(SECRETS[3]!))] : [],
])
const read = async (item: { files: { url: string }[] }) => {
  const stored = await mediaStorage().get(item.files[0]!.url.replace('/media/', ''))
  return Buffer.concat(await stored!.stream.toArray())
}

describe('images', () => {
  it('lose location and camera data, are turned upright and get smaller versions', async () => {
    const source = await plain(2400, 1200).withMetadata({ orientation: 6 }).withExifMerge({
      IFD0: { Make: 'SecretCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 3230/100' },
    }).jpeg().toBuffer()
    expect(source.includes('SecretCam')).toBe(true)
    expect((await sharp(source).metadata()).orientation).toBe(6)

    const result = await upload(source, { alt: { en: 'A blue wall' } })
    expect(result).toMatchObject({ kind: 'image', width: 1200, height: 2400, alt: { en: 'A blue wall' } })
    expect(result.files.map(file => file.width)).toEqual([320, 640, 960, 1200])
    expect(result.placeholder).toMatch(/^data:image\/webp;base64,/)
    expect(result.placeholder!.length).toBeLessThan(500)
    for (const file of result.files) {
      const stored = await mediaStorage().get(file.url.replace('/media/', ''))
      const data = Buffer.concat(await stored!.stream.toArray())
      const facts = await sharp(data).metadata()
      expect(facts).toMatchObject({ format: 'webp', width: file.width, height: file.height })
      expect([facts.exif, facts.xmp, facts.iptc, facts.icc, facts.orientation]).toEqual(Array(5).fill(undefined))
      expect(data.includes('SecretCam')).toBe(false)
    }
  })

  it('keep transparency and are never enlarged', async () => {
    const source = await sharp({ create: { width: 50, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    const { files } = await upload(source)
    expect(files).toMatchObject([{ width: 50, height: 20 }])
    const stored = await mediaStorage().get(files[0]!.url.replace('/media/', ''))
    expect((await sharp(Buffer.concat(await stored!.stream.toArray())).metadata()).hasAlpha).toBe(true)
  })

  it.each<[string, () => Buffer | Promise<Buffer>, string]>([
    ['SVG', () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'unsupported_type'],
    ['SVG after a long comment', () => Buffer.from(`<?xml version="1.0"?><!--${'x'.repeat(900)}--><svg/>`), 'unsupported_type'],
    ['SVG in UTF-16', () => Buffer.from('\uFEFF<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf16le'), 'unsupported_type'],
    ['HTML', () => Buffer.from('<!doctype html><script>1</script>'), 'unsupported_type'],
    ['TIFF', () => plain(10, 10).tiff().toBuffer(), 'unsupported_type'],
    ['HEIC', () => box('ftyp', Buffer.from('heic\0\0\0\0mif1heic')), 'unsupported_type'],
    ['nothing', () => Buffer.alloc(0), 'unsupported_type'],
    ['a PNG that is cut off', async () => (await plain(500, 500).png({ compressionLevel: 0 }).toBuffer()).subarray(0, 5000), 'unreadable_image'],
    ['a PNG header before a script', () => Buffer.from('\x89PNG\r\n\x1A\n<script>', 'latin1'), 'unreadable_image'],
    ['a decompression bomb', () => plain(9000, 9000).png().toBuffer(), 'unreadable_image'],
    ['an animation', () => animation(), 'unreadable_image'],
    ['an MP4 without its index', () => mp4().subarray(0, 3000), 'unreadable_video'],
    ['an MP4 that ends early', () => Buffer.concat([mp4(), numbers(5000), text('mdat'), Buffer.alloc(50)]), 'unreadable_video'],
    ['a WebM of unknown size', () => webm(), 'size_needed'],
    ['Matroska', () => Buffer.concat([Buffer.from([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x82, 0x88]), Buffer.from('matroska')]), 'unsupported_type'],
  ])('%s is refused and leaves no file or row', async (_name, make, reason) => {
    const files = storedFiles()
    const rows = await db.$count(media)
    await expect(upload(await make())).rejects.toMatchObject({ code: 'invalid_input', details: { reason } })
    expect(storedFiles()).toEqual(files)
    expect(await db.$count(media)).toBe(rows)
  })

  it('are stopped at the size limit without reading on', async () => {
    let sent = 0
    const endless = new Readable({ read() {
      sent += 1024 * 1024
      this.push(sent === 1024 * 1024 ? Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(1024 * 1024)]) : Buffer.alloc(1024 * 1024))
    } })
    await expect(upload(endless)).rejects.toMatchObject({ details: { reason: 'too_large' } })
    expect(sent).toBeLessThan(30 * 1024 * 1024)
    endless.destroy()
  })
})

/** Two frames, made without an image library: 1 by 1 pixel, black and white. */
function animation(): Buffer {
  const frame = '21f904000a0000002c0000000001000100000202440100'
  return Buffer.from(`47494638396101000100800100000000ffffff${frame}${frame}3b`, 'hex')
}

describe('videos', () => {
  it('keep picture and sound, with size, turn and length from the file and a poster', async () => {
    const poster = await image()
    const result = await upload(mp4(), { poster, width: 10_000, height: 10_000 })
    expect(result).toMatchObject({ kind: 'video', width: 1080, height: 1920, durationMs: 12_500, poster: { ref: poster } })
    expect(await upload(mp4(upright))).toMatchObject({ width: 1920, height: 1080 })
    expect(await upload(webm(), { width: 640, height: 360, durationMs: 4000 })).toMatchObject({ width: 640, height: 360, durationMs: 4000 })
    await expect(upload(await plain(20, 20).png().toBuffer(), { poster })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(run(updateMedia, { media: poster, poster: result.ref }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('MP4 lose location, device and times at every level, and nothing moves', async () => {
    const source = mp4(upright, true)
    for (const secret of SECRETS) expect(source.includes(text(secret)), secret).toBe(true)
    const result = await read(await upload(source))
    for (const secret of [...SECRETS, '\u00A9xyz', 'ISO6709']) expect(result.includes(text(secret)), secret).toBe(false)
    expect(result.includes(numbers(0x65123456))).toBe(false)
    // The same length, and every sample that the picture's index points to is where it was.
    expect(result.length).toBe(source.length)
    const first = source.indexOf(picture)
    const second = first + picture.length + telemetry.length
    for (const at of [first, second]) expect(result.subarray(at, at + picture.length).equals(picture)).toBe(true)
    const table = source.indexOf(text('stbl'))
    expect(result.subarray(table, table + 88).equals(source.subarray(table, table + 88))).toBe(true)
    // Cleaning a clean file changes nothing.
    expect((await read(await upload(result))).equals(result)).toBe(true)
  })

  it('WebM lose tags, attachments and titles, and nothing moves', async () => {
    const source = webm({ secret: true })
    const size = { width: 640, height: 360 }
    const result = await read(await upload(source, size))
    for (const secret of SECRETS) expect(result.includes(text(secret)), secret).toBe(false)
    expect(result.length).toBe(source.length)
    for (let at = source.indexOf(picture); at >= 0; at = source.indexOf(picture, at + 1)) expect(result.subarray(at, at + picture.length).equals(picture)).toBe(true)
    expect((await read(await upload(result, size))).equals(result)).toBe(true)
    await expect(upload(webm({ trackType: 0x21 }), size)).rejects.toMatchObject({ details: { reason: 'extra_tracks' } })
    await expect(upload(source.subarray(0, -10), size)).rejects.toMatchObject({ details: { reason: 'unreadable_video' } })
  })

  it('with an index that lies do not keep the server busy or write outside the file', async () => {
    const source = mp4(upright, true)
    const offsets = source.lastIndexOf(text('stco'))
    source.writeUInt32BE(0xFFFFFFF0, offsets + 12)
    await expect(upload(source)).rejects.toMatchObject({ details: { reason: 'unreadable_video' } })
  })
})

describe('limits', () => {
  it('let few pieces of work run at once, share fairly and refuse a line that is too long', async () => {
    const withSlot = createSlots({ total: 3, perOwner: 2, waiting: 6, waitingPerOwner: 4, maxWaitMs: 5000 })
    const running: string[] = []
    let most = 0
    const work = (owner: string) => withSlot(owner, async () => {
      running.push(owner)
      most = Math.max(most, running.length)
      expect(running.filter(item => item === owner).length).toBeLessThanOrEqual(2)
      await new Promise(resolve => setTimeout(resolve, 20))
      running.splice(running.indexOf(owner), 1)
      return owner
    })
    const greedy = Array.from({ length: 10 }, () => work('a'))
    const other = work('b')
    expect(await Promise.race([Promise.any(greedy), other])).toBeDefined()
    const results = await Promise.allSettled([...greedy, other])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(7)
    expect(results.find(result => result.status === 'rejected')!.reason).toMatchObject({ code: 'rate_limited', details: { retryAfterSeconds: 10 } })
    expect(most).toBe(3)

    const impatient = createSlots({ total: 1, perOwner: 1, waiting: 5, waitingPerOwner: 5, maxWaitMs: 30 })
    const long = impatient('a', () => new Promise(resolve => setTimeout(resolve, 100)))
    await expect(impatient('b', async () => 'late')).rejects.toMatchObject({ code: 'rate_limited' })
    await long
    expect(await impatient('b', async () => 'now')).toBe('now')
  })

  it('refuse files when the disk is almost full', async () => {
    const files = storedFiles()
    disk.free = 520 * 1024 * 1024
    await expect(image()).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'disk_full' } })
    disk.free = null
    expect(storedFiles()).toEqual(files)
    await image()
  })

  it('leave nothing of an interrupted upload after a restart', async () => {
    const files = storedFiles()
    for (const [name, age] of [['incoming/old.tmp', 60], ['images/x.webp.1.tmp', 60], ['incoming/new.tmp', -60]] as const) {
      writeFileSync(join(uploadsDir, name), 'x')
      utimesSync(join(uploadsDir, name), new Date(), new Date(Date.now() - age * 1000))
    }
    expect(await removeUnfinishedFiles(uploadsDir, new Date())).toBe(2)
    expect(storedFiles()).toEqual([...files, 'new.tmp'].sort())
    rmSync(join(uploadsDir, 'incoming/new.tmp'))
    expect(await removeUnfinishedFiles(join(uploadsDir, 'none'), new Date())).toBe(0)
  })

  it('give a large upload time, but not headers or other bodies', async () => {
    const server = createServer({ requestTimeout: 300, headersTimeout: 200, connectionsCheckingInterval: 50 }, (request, response) => {
      if (raised) limitRequest(request)
      request.on('error', () => {}).on('end', () => response.end('done')).resume()
    })
    let raised = false
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    const slow = () => new Promise<number | string>((resolve) => {
      const request = httpRequest({ port, path: '/api/panel/media?name=a', method: 'POST', headers: { 'content-length': 10 } }, response => resolve(response.statusCode!))
      request.on('error', error => resolve(error.message))
      request.write('12345')
      setTimeout(() => request.end('67890'), 700)
    })
    expect(await slow()).not.toBe(200)
    raised = true
    expect(await slow()).toBe(200)
    expect([server.requestTimeout, server.headersTimeout]).toEqual([3_600_000, 30_000])
    server.closeAllConnections()
    server.close()
  })
})

describe('the library', () => {
  it('lists, describes and pages', async () => {
    const [a, b] = [await image(), await image()]
    await run(updateMedia, { media: a, alt: { fa: 'دیوار', en: 'Wall' }, name: 'wall 50%' }, EDITOR)
    expect(await run(updateMedia, { media: a, alt: { en: null } }, EDITOR)).toMatchObject({ alt: { fa: 'دیوار' }, name: 'wall 50%' })
    expect(await run(updateMedia, { media: a, focus: { x: 0, y: 100 } }, EDITOR)).toMatchObject({ focus: { x: 0, y: 100 } })
    expect(await run(updateMedia, { media: a, name: 'wall 50%' }, EDITOR)).toMatchObject({ focus: { x: 0, y: 100 } })
    expect(await run(updateMedia, { media: a, focus: null }, EDITOR)).toMatchObject({ focus: null })
    for (const focus of [{ x: 101, y: 0 }, { x: 1.5, y: 0 }, { x: 1 }]) await expect(run(updateMedia, { media: a, focus } as never, EDITOR)).rejects.toBeInstanceOf(Error)
    expect((await run(listMedia, { name: '0%' }, EDITOR)).items.map(item => item.ref)).toEqual([a])
    expect((await run(listMedia, { missingAlt: true, limit: 1 }, EDITOR)).items[0]!.ref).toBe(b)
    expect((await run(listMedia, { limit: 1, before: b }, EDITOR)).items[0]!.ref).toBe(a)
  })

  it('does not delete what is in use anywhere, and removes the files of the rest', async () => {
    const [inProduct, inVariant, inCategory, inTheme] = [await image(), await image(), await image(), await image()]
    const product = await run(createProduct, { title: { en: 'Framed' }, media: [inProduct], variants: [{ price: 1, image: inVariant }] }, EDITOR)
    const category = await run(createCategory, { name: { en: 'Pictures' }, image: inCategory }, EDITOR)
    await run(updateThemeDraft, { patch: { composition: { home: { sections: [{ id: 'a', type: 'rich-text', settings: { heading: { en: inTheme } } }] } } } }, OWNER)
    const users = [[inProduct, product.ref], [inVariant, product.variants[0]!.ref], [inCategory, category.ref], [inTheme, 'theme/draft']]
    for (const [ref, user] of users) {
      await expect(run(deleteMedia, { media: ref }, EDITOR)).rejects.toMatchObject({ code: 'conflict', details: { usedBy: [user] } })
      expect((await run(getMedia, { media: ref }, EDITOR)).usedBy).toEqual([user])
    }
    await expect(run(deleteMedia, { media: inProduct }, mcpActor(new Set(['media.write'])))).rejects.toMatchObject({ code: 'approval_required' })

    await run(updateProduct, { product: product.ref, media: [] }, EDITOR)
    const before = storedFiles().length
    await run(deleteMedia, { media: inProduct }, EDITOR)
    expect(storedFiles().length).toBeLessThan(before)
    await expect(run(updateProduct, { product: product.ref, media: [inProduct] }, EDITOR)).rejects.toMatchObject({ code: 'not_found', details: { missing: [inProduct] } })
  })

  it('is checked when a theme names it, and restoring an old theme says what is gone', async () => {
    const [owner] = await db.insert(staff).values({ name: 'Owner', email: 'theme@example.com', role: 'owner', passwordHash: 'x' }).returning()
    const actor = { ...OWNER, staffId: owner!.id } as typeof OWNER
    const show = (ref: string | null) => run(updateThemeDraft, { patch: { composition: { home: { sections: ref ? [{ id: 'a', type: 'rich-text', settings: { heading: { en: ref } } }] : [] } } } }, actor)
    await expect(show('M-99999')).rejects.toMatchObject({ code: 'not_found', details: { missing: ['M-99999'] } })
    const ref = await image()
    await show(ref)
    const { version } = await run(publishTheme, {}, actor)
    await show(null)
    await expect(run(deleteMedia, { media: ref }, EDITOR)).rejects.toMatchObject({ details: { usedBy: ['theme/published'] } })
    await run(publishTheme, {}, actor)
    await run(deleteMedia, { media: ref }, EDITOR)
    expect(await run(restoreTheme, { version }, actor)).toMatchObject({ missingMedia: [ref] })
    // The restored draft can still be edited.
    await run(updateThemeDraft, { patch: { style: { radius: 'none' } } }, actor)

    for (let round = 0; round < 8; round++) {
      await show(null)
      const next = await image(20, 20)
      const [shown, deleted] = await Promise.allSettled([show(next), run(deleteMedia, { media: next }, EDITOR)])
      expect([shown.status, deleted.status].sort()).toEqual(['fulfilled', 'rejected'])
    }
  })

  it('never leaves a product with a deleted image when both happen at once', async () => {
    const product = await run(createProduct, { title: { en: 'Racer' }, variants: [{ price: 1 }] }, EDITOR)
    for (let round = 0; round < 10; round++) {
      const ref = await image(20, 20)
      const [attached, deleted] = await Promise.allSettled([
        run(updateProduct, { product: product.ref, media: [ref] }, EDITOR), run(deleteMedia, { media: ref }, EDITOR),
      ])
      expect([attached.status, deleted.status].sort()).toEqual(['fulfilled', 'rejected'])
      const view = await run(getProduct, { product: product.ref }, EDITOR)
      expect(view.media.some(item => item.ref === ref)).toBe(attached.status === 'fulfilled')
    }
  })

  it('is closed to visitors and to connections without the scope', async () => {
    for (const operation of mediaOperations) {
      await expect(run(operation as never, {}, VISITOR), operation.name).rejects.toMatchObject({ code: 'unauthenticated' })
    }
    await expect(run(importMedia, { url: 'https://example.com/a.png' }, mcpActor(new Set(['media.read'])))).rejects.toMatchObject({ code: 'forbidden' })
    await expect(run(uploadMedia, {}, mcpActor(new Set(['media.write'])))).rejects.toMatchObject({ code: 'not_available' })
    await expect(run(uploadMedia, { file: { pipe: 1 } }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
  })
})

describe('the upload address', () => {
  const server = createServer(toNodeListener(createApp().use(createRouter().post('/api/panel/media', handler))))
  let address: string
  let cookie: string
  beforeAll(async () => {
    const [account] = await db.insert(staff).values({ name: 'Uploader', email: 'up@example.com', role: 'editor', passwordHash: 'x' }).returning()
    cookie = `__Host-hojreh-session=${await createSession(db, account!)}`
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/panel/media`
  })
  afterAll(() => void server.close())
  const send = async (query: string, body: BodyInit, headers: Record<string, string> = { cookie }) => {
    const response = await fetch(address + query, { method: 'POST', headers, body, duplex: 'half' } as RequestInit)
    return { status: response.status, body: await response.json() }
  }

  it('takes the file as the body and its details from the query', async () => {
    const body = new Uint8Array(await plain(30, 30).jpeg().toBuffer())
    const query = `?name=photo&alt.fa=${encodeURIComponent('آبی')}`
    // A wrong type is no hindrance: only the content counts.
    expect(await send(query, body, { cookie, 'content-type': 'text/html' })).toMatchObject({ status: 200, body: { result: { name: 'photo', alt: { fa: 'آبی' }, width: 30 } } })
    expect((await send('', body, {})).status).toBe(401)
    expect(await send('?poster=X', body)).toMatchObject({ status: 400, body: { error: { details: { issues: [{ path: 'poster' }] } } } })
    const form = new FormData()
    form.set('file', new Blob([body]))
    expect(await send('', form)).toMatchObject({ status: 400, body: { error: { details: { reason: 'form_not_supported' } } } })
  })

  it('answers a file that is too large, and cleans up after one that breaks off', async () => {
    const files = storedFiles()
    const large = new Uint8Array(30 * 1024 * 1024)
    large.set([0xFF, 0xD8, 0xFF])
    expect(await send('', large)).toMatchObject({ status: 400, body: { error: { details: { reason: 'too_large' } } } })

    const rows = await db.$count(media)
    await new Promise<void>((resolve) => {
      const request = httpRequest(address, { method: 'POST', headers: { cookie, 'content-length': 100_000 } })
      request.on('error', () => resolve())
      request.write(mp4(), () => setTimeout(() => request.destroy(new Error('gone')), 100))
    })
    await vi.waitFor(() => expect(storedFiles()).toEqual(files))
    expect(await db.$count(media)).toBe(rows)
  })
})

describe('import from an address', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '192.0.2.1', '198.18.0.1', '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '64:ff9b::a00:1', '2002:7f00:1::',
    '2001:0:1::', '2001:db8::1', 'example.com', '',
  ])('does not count %j as public', address => expect(isPublicAddress(address)).toBe(false))
  it.each(['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111', '2a00:1450:4001::1'])('counts %s as public', address => expect(isPublicAddress(address)).toBe(true))

  it.each([
    'http://example.com/a.png', 'ftp://example.com/a', 'file:///etc/passwd', 'https://user:pass@example.com/', 'https://example.com:8443/', 'not an address',
    'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://[::ffff:169.254.169.254]/', 'https://localhost/', 'https://localhost./',
  ])('refuses %s', async (url) => {
    await expect(run(importMedia, { url }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
  })

  /** A web server on this machine that stands in for the internet; `names` is its DNS. */
  const visited: string[] = []
  const server = createServer(async (request, response) => {
    const { host } = request.headers
    visited.push(`${host}${request.url}`)
    if (request.url === '/loop') return response.writeHead(302, { location: '/loop' }).end()
    if (request.url === '/slow') return void response.writeHead(200).write('x')
    if (request.url === '/gzip') return response.writeHead(200, { 'content-encoding': 'gzip' }).end('x')
    if (request.url === '/ok') return response.end(await plain(20, 20).png().toBuffer())
    const target = new URL(request.url!, 'http://x').searchParams.get('to')
    if (target) return response.writeHead(302, { location: target }).end()
    response.writeHead(404).end()
  })
  let port: number
  beforeAll(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })

  const PUBLIC = '93.184.215.14'
  const network = (names: Record<string, string[]>): Partial<Network> => ({
    resolve: async host => (names[host] ?? []).map(address => ({ address, family: 4 })),
    // Uses the checked lookup like a real connection would, then goes to the server above.
    request: (url, options) => httpRequest({
      ...options, host: url.hostname, path: url.pathname + url.search, port, headers: { host: url.hostname },
      lookup: (host, lookupOptions, callback) => options.lookup!(host, lookupOptions, (error) => {
        if (error) callback(error, '', 4)
        else if (lookupOptions.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
        else callback(null, '127.0.0.1', 4)
      }),
    }) as never,
  })

  it('follows redirects between public servers', async () => {
    const response = await openPublicUrl('https://a.example/?to=https://b.example/ok', network({ 'a.example': [PUBLIC], 'b.example': [PUBLIC] }))
    expect(response.statusCode).toBe(200)
    response.destroy()
  })

  it.each([
    ['a name with a private address', 'https://inside.example/ok'],
    ['one private address among public ones', 'https://mixed.example/ok'],
    ['an unknown name', 'https://nowhere.example/ok'],
    ['a redirect to a private name', 'https://a.example/?to=https://inside.example/ok'],
    ['a redirect to a literal private address', 'https://a.example/?to=https://169.254.169.254/latest'],
    ['a redirect to http', 'https://a.example/?to=http://a.example/ok'],
  ])('does not reach %s', async (_name, url) => {
    visited.length = 0
    const names = { 'a.example': [PUBLIC], 'inside.example': ['10.0.0.5'], 'mixed.example': [PUBLIC, '127.0.0.1'] }
    await expect(openPublicUrl(url, network(names))).rejects.toMatchObject({ code: 'invalid_input' })
    expect(visited.filter(item => !item.startsWith('a.example/?to='))).toEqual([])
  })

  it('connects to the very address that was checked, whatever the name says a moment later', async () => {
    const answers = [PUBLIC, '127.0.0.1']
    const resolve = vi.fn(async () => [{ address: answers.shift()!, family: 4 }])
    const connected: unknown[] = []
    const request: Network['request'] = (url, options) => {
      expect(options.agent).toBe(false)
      options.lookup!(url.hostname, { all: true }, (error, found) => connected.push(error, found))
      return httpRequest({ port, path: '/ok' }) as never
    }
    const response = await openPublicUrl('https://rebind.example/ok', { resolve, request })
    response.destroy()
    expect(connected).toEqual([null, [{ address: PUBLIC, family: 4 }]])
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('gives up on endless redirects, slow servers, compression and errors', async () => {
    const names = network({ 'a.example': [PUBLIC] })
    for (const path of ['loop', 'gzip', 'missing']) {
      await expect(openPublicUrl(`https://a.example/${path}`, names), path).rejects.toMatchObject({ details: { reason: 'download_failed' } })
    }
    const slow = await openPublicUrl('https://a.example/slow', { ...names, timeLimitMs: 200 })
    await expect(slow.toArray()).rejects.toThrow()
  })
})

it('records media changes in the audit log', async () => {
  const ref = await image()
  await run(updateMedia, { media: ref, alt: { en: 'New' } }, EDITOR)
  const rows = await db.select().from(auditLog).where(eq(auditLog.target, ref)).orderBy(auditLog.id)
  expect(rows.map(row => [row.operation, (row.after as { alt: object }).alt])).toEqual([['media.upload', {}], ['media.update', { en: 'New' }]])
})
