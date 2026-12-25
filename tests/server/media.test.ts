import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, get } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { createApp, createRouter, toNodeListener } from 'h3'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { localStorage } from '../../server/drivers/storage/local'
import type { StorageDriver } from '../../server/drivers/types'
import handler from '../../server/routes/media/[...key].get'

const uploadsDir = mkdtempSync(join(tmpdir(), 'hojreh-media-'))
const storage = localStorage.create({}, { url: '', uploadsDir }) as StorageDriver
let opened: Readable[] = []

vi.mock('../../server/runtime', () => ({
  getDriver: async (): Promise<StorageDriver> => ({
    ...storage,
    get: async (...args) => {
      const file = await storage.get(...args)
      if (file) opened.push(file.stream)
      return file
    },
  }),
}))

const server = createServer(toNodeListener(createApp().use(createRouter().get('/media/**:key', handler).head('/media/**:key', handler))))
let origin: string

beforeAll(async () => {
  // Larger than every buffer on the way, so the file is still open when the client leaves.
  await storage.put('big.mp4', Buffer.alloc(30_000_000))
  await storage.put('small.png', Buffer.from('0123456789'))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.close()
  rmSync(uploadsDir, { recursive: true, force: true })
})
beforeEach(() => { opened = [] })

it.each([['whole file', {}], ['range', { range: 'bytes=100-' }]])('closes the file when a visitor leaves during a %s', async (_what, headers) => {
  await new Promise<void>((resolve) => {
    const request = get(`${origin}/media/big.mp4`, { headers }, response => response.once('data', () => {
      request.destroy()
      resolve()
    }))
    request.on('error', () => {})
  })
  expect(opened).toHaveLength(1)
  await vi.waitFor(() => expect(opened[0]!.closed).toBe(true), 2000)
})

it('serves ranges, answers HEAD without opening the file, and does not find impossible names', async () => {
  const part = await fetch(`${origin}/media/small.png`, { headers: { range: 'bytes=2-4' } })
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/10', '234'])
  expect((await fetch(`${origin}/media/small.png`, { headers: { range: 'bytes=99-' } })).status).toBe(416)

  opened = []
  const head = await fetch(`${origin}/media/small.png`, { method: 'HEAD' })
  expect([head.status, head.headers.get('content-length'), opened.length]).toEqual([200, '10', 0])
  for (const key of ['none.png', `${'a'.repeat(300)}.png`, 'x.html']) expect((await fetch(`${origin}/media/${key}`)).status).toBe(404)
})
