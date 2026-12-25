import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApp, createRouter, toNodeListener } from 'h3'
import type pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Permission } from '../../shared/permissions'
import handler from '../../server/api/upload'
import { connectionActor, endConnection, insertConnection } from '../../server/auth/connections'
import type { McpActor } from '../../server/auth/connections'
import { removeExpired } from '../../server/cleanup'
import type { Database } from '../../server/db/client'
import { auditLog, mcpConnections, media, mediaUploads, staff } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { requestUpload } from '../../server/operations/media/uploads'
import type { RunOperation } from '../../server/operations/runner'
import { EDITOR, testDatabase } from '../support/database'
import { storedFiles } from '../support/uploads'

const services = vi.hoisted(() => ({}) as { db: Database, run: RunOperation })
vi.mock('../../server/runtime', async () => ({
  ...(await import('../support/uploads')).runtime,
  getDb: () => services.db,
  runOperation: (...args: Parameters<RunOperation>) => services.run(...args),
}))

let pool: pg.Pool
let db: Database
let run: RunOperation
let agent: McpActor
let staffId: string
let origin: string
const server = createServer(toNodeListener(createApp().use(createRouter().use('/api/upload', handler))))

async function connect(scopes: Permission[] = ['media.write']): Promise<McpActor> {
  const expiresAt = new Date(Date.now() + 3_600_000)
  const id = await db.transaction(tx => insertConnection(tx, { staffId, kind: 'token', name: 'Agent', scopes, expiresAt }))
  const connection = (await db.select().from(mcpConnections)).find(item => item.id === id)!
  return connectionActor({ connection, staffName: 'Sam', role: 'editor' })
}

beforeAll(async () => {
  ({ pool, db, run } = await testDatabase())
  Object.assign(services, { db, run })
  const [person] = await db.insert(staff).values({ name: 'Sam', email: 'sam@example.com', role: 'editor', passwordHash: 'x' }).returning()
  staffId = person!.id
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  server.close()
  await pool.end()
})
beforeEach(async () => {
  await db.update(staff).set({ disabledAt: null })
  agent = await connect()
})

type File = { filename: string, [key: string]: unknown }
const ask = (...files: (string | File)[]) =>
  run(requestUpload, { files: files.map(file => typeof file === 'string' ? { filename: file } : file) }, agent)
const address = async (file: string | File = 'photo.png') => (await ask(file)).uploads[0]!.url
const send = async (url: string, body: BodyInit, init: RequestInit = {}) => {
  const response = await fetch(url.replace('https://shop.example', origin), { method: 'PUT', body, ...init })
  return { status: response.status, body: await response.json() }
}
const png = async (width = 40) => new Uint8Array(await sharp({ create: { width, height: 30, channels: 3, background: '#336699' } }).png().toBuffer())
const webm = () => {
  const element = (id: string, body: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(0x10000000 + body.length)
    return Buffer.concat([Buffer.from(id, 'hex'), length, body])
  }
  return new Uint8Array(Buffer.concat([
    element('1a45dfa3', element('4282', Buffer.from('webm'))), Buffer.from('1853806701ffffffffffffff', 'hex'),
    element('1654ae6b', element('ae', element('83', Buffer.from([1])))),
    Buffer.from('1f43b67501ffffffffffffff', 'hex'), element('e7', Buffer.alloc(4)), element('a3', Buffer.alloc(4000, 'picture')),
  ]))
}
const failure = (status: number, reason: string) => ({ status, body: { error: { details: { reason } } } })

describe('an upload address', () => {
  it('stores one file with what was said about it, as the agent, and then names it', async () => {
    const url = await address({ filename: 'photo.png', alt: { en: 'A blue wall' } })
    expect(url).toMatch(/^https:\/\/shop\.example\/api\/upload\?key=hojreh_upload_[\w-]{43}$/)
    const { status, body } = await send(`${url}&alt.fa=${encodeURIComponent('آبی')}`, await png())
    expect(status).toBe(200)
    expect(body.result).toEqual({ ref: expect.stringMatching(/^M-\d+$/), kind: 'image', name: 'photo.png', width: 40, height: 30 })
    const { ref } = body.result
    const [row] = (await db.select().from(media)).filter(item => `M-${item.id}` === ref)
    expect(row!.alt).toEqual({ en: 'A blue wall', fa: 'آبی' })
    expect((await db.select().from(auditLog)).filter(item => item.operation === 'media.receive').at(-1))
      .toMatchObject({ target: ref, actorType: 'mcp', connectionId: agent.connectionId })

    const files = storedFiles()
    expect(await send(url, await png())).toMatchObject({ status: 409, body: { error: { details: { reason: 'upload_used', media: ref } } } })
    expect(storedFiles()).toEqual(files)
  })

  it('takes several files from one call, also at once and with POST', async () => {
    const { uploads } = await ask('a.png', 'b.jpg', 'c.webp', 'd.gif')
    const body = await png()
    const answers = await Promise.all(uploads.map(({ url }) => send(url, body, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } })))
    expect(answers.map(answer => answer.status)).toEqual([200, 200, 200, 200])
    expect(answers.map(answer => answer.body.result.name)).toEqual(['a.png', 'b.jpg', 'c.webp', 'd.gif'])
  })

  it('keeps only one of two files sent at once', async () => {
    const url = await address()
    const before = storedFiles().length
    const answers = await Promise.all([send(url, await png()), send(url, await png())])
    expect(answers.map(answer => answer.status).sort()).toEqual([200, 409])
    expect(storedFiles().length).toBe(before + 1)
  })

  it('can be used again after a mistake', async () => {
    const url = await address()
    expect(await send(url, 'just text')).toMatchObject(failure(400, 'unsupported_type'))
    const form = new FormData()
    form.set('file', new Blob([await png()]))
    expect(await send(url, form)).toMatchObject(failure(400, 'form_not_supported'))
    const large = new Uint8Array(26 * 1024 * 1024)
    large.set([0xFF, 0xD8, 0xFF])
    expect(await send(url, large)).toMatchObject(failure(400, 'too_large'))
    expect(await send(url, webm())).toMatchObject(failure(400, 'size_needed'))
    expect(await send(`${url}&width=640&height=360`, webm())).toMatchObject(failure(400, 'wrong_kind'))
    expect((await send(url, await png())).status).toBe(200)
  })

  it('gives a video its poster', async () => {
    const poster = (await send(await address('clip.jpg'), await png())).body.result.ref
    const size = '&width=640&height=360'
    expect((await send(`${await address('clip.webm')}${size}&poster=${poster}`, webm())).body.result).toMatchObject({ kind: 'video', poster })
    expect((await send(`${await address('clip.webm')}${size}`, webm())).body.result).toMatchObject({ poster: null, hint: expect.stringContaining('media_update') })
    expect((await send(await address({ filename: 'clip.webm', poster, width: 640, height: 360 }), webm())).body.result).toMatchObject({ poster })
    await expect(ask({ filename: 'photo.png', poster })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(ask({ filename: 'clip.mp4', poster: 'M-99999' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('ends after an hour', async () => {
    const url = await address()
    await db.update(mediaUploads).set({ expiresAt: new Date(Date.now() - 1) })
    expect(await send(url, await png())).toMatchObject(failure(404, 'upload_expired'))
    await removeExpired(db)
    expect(await send(url, await png())).toMatchObject(failure(404, 'upload_expired'))
    await removeExpired(db, Date.now() + 25 * 60 * 60 * 1000)
    expect(await db.$count(mediaUploads)).toBe(0)
  })

  it('ends with its connection and account, also while a file is on its way', async () => {
    const url = await address()
    await db.update(staff).set({ disabledAt: new Date() })
    expect(await send(url, await png())).toMatchObject(failure(404, 'upload_unknown'))
    await db.update(staff).set({ disabledAt: null })

    const files = storedFiles()
    const noise = { create: { width: 60, height: 60, channels: 3, background: '#336699', noise: { type: 'gaussian', mean: 128, sigma: 40 } } } as const
    const picture = new Uint8Array(await sharp(noise).png().toBuffer())
    let end = () => {}
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(picture.slice(0, 1000))
      end = () => {
        controller.enqueue(picture.slice(1000))
        controller.close()
      }
    } })
    const sending = send(url, body, { duplex: 'half' } as RequestInit)
    await vi.waitFor(() => expect(storedFiles().length).toBe(files.length + 1))
    await db.transaction(tx => endConnection(tx, agent.connectionId, { now: new Date(), label: 'Sam' }))
    end()
    expect(await sending).toMatchObject(failure(404, 'upload_unknown'))
    expect(await send(url, picture)).toMatchObject(failure(404, 'upload_unknown'))
    expect(storedFiles()).toEqual(files)
  })

  it('needs the right key and method', async () => {
    expect(await send(`${origin}/api/upload`, 'x')).toMatchObject(failure(404, 'upload_unknown'))
    expect(await send(`${origin}/api/upload?key=hojreh_upload_${'a'.repeat(43)}`, 'x')).toMatchObject(failure(404, 'upload_unknown'))
    expect(await (await fetch((await address()).replace('https://shop.example', origin))).json()).toMatchObject(failure(400, 'send_with_put').body)
  })

  it('is stored and logged only as a hash', async () => {
    const url = await address()
    const token = new URL(url).searchParams.get('key')!
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await send(url, 'just text')
    expect(JSON.stringify([await db.select().from(mediaUploads), await db.select().from(auditLog), log.mock.calls])).not.toContain(token)
    log.mockRestore()
  })

  it('is given only to agents with the scope, for files the shop takes, and not without end', async () => {
    await expect(ask('photo.heic')).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(run(requestUpload, { files: [{ filename: 'a.png' }] }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(run(requestUpload, { files: [{ filename: 'a.png' }] }, await connect(['media.read']))).rejects.toMatchObject({ code: 'forbidden' })
    const twenty = Array.from({ length: 20 }, (_, index) => `${index}.png`)
    for (let round = 0; round < 5; round++) await ask(...twenty)
    await expect(ask('more.png')).rejects.toMatchObject({ code: 'rate_limited' })
    agent = await connect()
    await ask('mine.png')
    expect(registry.forMcp(agent).map(item => item.name)).toContain('media.request-upload')
    expect(registry.forMcp(agent).map(item => item.name)).not.toContain('media.receive')
  })
})
