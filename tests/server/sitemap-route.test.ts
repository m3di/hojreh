import { createApp, toWebHandler } from 'h3'
import type { EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runOperation = vi.hoisted(() => vi.fn())
vi.mock('../../server/runtime', () => ({ runOperation, getConfig: () => ({ url: 'https://shop.example' }) }))

let request: (part: string) => Promise<Response>
let made: number[]

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.resetModules()
  made = []
  runOperation.mockReset().mockImplementation(async ({ name }: { name: string }, { part }: { part: number }) => {
    if (name === 'storefront.get-shop') return { settings: { languages: { default: 'en' } } }
    made.push(part)
    return { parts: 2, entries: [] }
  })
  const route = (await import('../../server/routes/sitemap/[part].get')).default as EventHandler
  const app = createApp().use((event) => {
    event.context.params = { part: event.path.slice(1) }
    return route(event)
  })
  const handle = toWebHandler(app)
  request = part => handle(new Request(`http://localhost/${part}`))
})
afterEach(() => vi.useRealTimers())

describe('sitemap parts', () => {
  it('are made once for requests at the same time, and again after five minutes', async () => {
    const all = await Promise.all(['0.xml', '0.xml', '1.xml'].map(request))
    expect(all.map(response => response.status)).toEqual([200, 200, 200])
    expect(made.sort()).toEqual([0, 1])
    vi.setSystemTime(Date.now() + 6 * 60_000)
    await request('0.xml')
    expect(made).toHaveLength(3)
  })

  it('are not remembered when they do not exist or failed', async () => {
    expect((await request('7.xml')).status).toBe(404)
    expect((await request('7.xml')).status).toBe(404)
    expect(made).toEqual([7, 7])
    runOperation.mockRejectedValueOnce(new Error('database away'))
    expect((await request('0.xml')).status).toBe(500)
    expect((await request('0.xml')).status).toBe(200)
  })
})
