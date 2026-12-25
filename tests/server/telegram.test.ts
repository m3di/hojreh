import { request as plainRequest } from 'node:http'
import type { RequestOptions } from 'node:http'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../server/config'
import { createTelegram, telegram } from '../../server/drivers/messaging/telegram'
import type { MessagingError } from '../../server/drivers/types'
import { messagingContract } from '../contracts/messaging'
import { BOT_TOKEN, startTelegram } from '../support/telegram'

let bot: Awaited<ReturnType<typeof startTelegram>>
beforeAll(async () => { bot = await startTelegram() })
afterAll(() => bot.stop())
beforeEach(() => {
  bot.sent.length = 0
  bot.calls.length = 0
})

const make = (settings: { token?: string, apiUrl?: string } = {}, url: string | undefined = bot.url, timeoutMs = 2000) =>
  createTelegram({ token: BOT_TOKEN, ...settings }, url, { timeoutMs })
const message = { to: '42', text: 'Hello', expiresAt: new Date(Date.now() + 60_000), urgent: true }
const failure = (work: Promise<unknown>) => work.then(() => { throw new Error('It worked') }, (error: MessagingError) => error)

describe('Telegram', () => {
  messagingContract({
    works: () => make(), refuses: () => make({ token: '123456789:AAAnotherTokenThatNobodyKnows_12345' }), silent: () => make({}, 'http://127.0.0.1:9'), to: '42', secret: 'AAFakeToken',
  })

  it('asks for no formatting and no previews, and is quiet about what is not urgent', async () => {
    await make().send({ ...message, urgent: false })
    expect(bot.calls).toEqual([{ method: 'sendMessage', body: { chat_id: '42', text: 'Hello', disable_notification: true, link_preview_options: { is_disabled: true } } }])
  })

  it.each([
    ['gone', { code: 403, description: 'Forbidden: bot was blocked by the user' }, {}],
    ['gone', { code: 400, description: 'Bad Request: chat not found' }, {}],
    ['gone', { code: 400, description: 'Bad Request: not enough rights to send text messages to the chat' }, {}],
    ['gone', { code: 400, description: 'Bad Request: group chat was upgraded', parameters: { migrate_to_chat_id: -1001 } }, { movedTo: '-1001' }],
    ['slow-down', { code: 429, parameters: { retry_after: 7 } }, { retryAfterSeconds: 7 }],
    ['bad-token', { code: 401 }, {}],
    ['bad-token', { code: 404 }, {}],
    ['no-connection', { code: 500 }, { maybeSent: true }],
    ['refused', { code: 400, description: 'Bad Request: message text is empty' }, {}],
    ['refused', { code: 400, description: 'Bad Request: TOPIC_CLOSED' }, {}],
    ['refused', { code: 403, description: 'Forbidden: something new' }, {}],
    ['no-connection', 'garbage', { maybeSent: true }],
    ['no-connection', 'error', { maybeSent: true }],
    ['no-connection', 'lost', { maybeSent: true }],
    ['no-connection', 'silent', { maybeSent: true }],
  ] as const)('says %s for %j', async (kind, trouble, details) => {
    bot.trouble.sendMessage = [trouble]
    const error = await failure(make({}, bot.url, 200).send(message))
    expect([error.kind, error.details.retryAfterSeconds, error.details.movedTo, error.details.maybeSent ?? false]).toEqual(
      [kind, 'retryAfterSeconds' in details ? 7 : undefined, 'movedTo' in details ? '-1001' : undefined, 'maybeSent' in details])
  })

  it('knows that nothing was sent when there was no connection', async () => {
    expect((await failure(make({}, 'http://127.0.0.1:9').send(message))).details.maybeSent).toBe(false)
  })

  it('keeps the token out of what a relay writes into an error', async () => {
    bot.trouble.sendMessage = [{ code: 400, description: `Bad Request: https://relay.example/bot${BOT_TOKEN}/sendMessage` }]
    expect((await failure(make().send(message))).message).not.toContain(BOT_TOKEN)
    // In any form, so nothing of what it says is passed on.
    bot.trouble.sendMessage = [{ code: 400, description: `Bad Request: /bot${encodeURIComponent(BOT_TOKEN)}/sendMessage` }]
    expect((await failure(make().send(message))).message).toBe('Telegram refused a message to this chat (400)')
  })

  it.each([[1e300, 3600], [90_000, 3600], [-5, 1], ['x', 30], [undefined, 30]])('believes no absurd time to wait: %s', async (asked, seconds) => {
    bot.trouble.sendMessage = [{ code: 429, parameters: { retry_after: asked } }]
    expect((await failure(make().send(message))).details.retryAfterSeconds).toBe(seconds)
  })

  it('blames no chat when another question than a message is refused', async () => {
    bot.trouble.getUpdates = [{ code: 400, description: 'Bad Request: chat not found' }]
    expect((await failure(make().connect.opened(null))).kind).toBe('no-connection')
  })

  it('takes a link from an anonymous administrator of the group, and from no other bot', async () => {
    const { connect } = make()
    const code = 'b'.repeat(32)
    const group = connect.link('sample_shop_bot', code, 'group')
    const { next } = await connect.opened(null)
    bot.open(group, -10, 'Bot', { from: { id: 5, is_bot: true } })
    bot.open(group, -10, 'Channel', { from: { id: 5, is_bot: true }, sender_chat: { id: -77 } })
    bot.open(group, -9, 'Shop team', { from: { id: 1087968824, is_bot: true }, sender_chat: { id: -9 } })
    const opened = await connect.opened(next)
    await connect.opened(opened.next)
    expect(opened.links).toEqual([{ code, address: '-9', target: 'group', name: 'Shop team' }])
  })

  it('never makes an address from something that is no token', async () => {
    for (const token of ['', '../../x', `${BOT_TOKEN}/../y`, 'token']) expect((await failure(make({ token }).send(message))).kind).toBe('bad-token')
    expect(bot.calls).toEqual([])
    // Copied with a space or a line break.
    await make({ token: ` ${BOT_TOKEN}\n` }).send(message)
  })

  it('reads only opened links, and nothing else that people write', async () => {
    const { connect } = make()
    const code = 'a'.repeat(32)
    expect(await connect.account()).toEqual({ id: '123456789', name: 'sample_shop_bot' })
    const [person, group] = [connect.link('sample_shop_bot', code, 'person'), connect.link('sample_shop_bot', code, 'group')]
    expect([person, group]).toEqual([`https://t.me/sample_shop_bot?start=${code}`, `https://t.me/sample_shop_bot?startgroup=${code}`])
    bot.say(7, 'Hello, who are you?')
    bot.say(7, '/start')
    bot.open(person, 8, 'Sara')
    bot.open(group, -9, 'Shop team')
    const { links, next, more } = await connect.opened(null)
    expect(links).toEqual([{ code, address: '8', target: 'person', name: 'Sara' }, { code, address: '-9', target: 'group', name: 'Shop team' }])
    expect(more).toBe(false)
    expect(await connect.opened(next)).toEqual({ links: [], next, more: false })
  })
})

describe('another address of the API', () => {
  const settings = (apiUrl: string) => telegram.settings.safeParse({ token: BOT_TOKEN, apiUrl }).success
  it.each(['https://relay.example', 'https://relay.example/telegram/'])('may be %s', url => expect(settings(url)).toBe(true))
  it.each([
    'http://relay.example', 'https://127.0.0.1', 'https://10.0.0.5/bot', 'https://[::1]', 'https://169.254.169.254', 'https://relay.example:8443', 'https://user:pass@relay.example',
    'https://relay.example/?a=1', 'https://relay.example/#a', 'relay.example', 'ftp://relay.example', 'https://2130706433',
  ])('may not be %s', url => expect(settings(url)).toBe(false))

  /** Lets the checked lookup run, and then connects to the stand-in instead. */
  const through = (addresses: string[], seen: string[] = []) => ({
    resolve: async () => addresses.map(address => ({ address, family: 4 })),
    request: (url: URL, options: RequestOptions) => {
      seen.push(url.href.replace(BOT_TOKEN, 'TOKEN'))
      return plainRequest(new URL(url.href.replace(/^https:\/\/[^/]+(?:\/telegram)?/, 'http://relay.example')), {
        ...options, port: new URL(bot.url).port, lookup: (host, how, callback) => options.lookup!(host, { all: false }, error => how.all ? callback(error, [{ address: '127.0.0.1', family: 4 }]) : callback(error, '127.0.0.1', 4)),
      })
    },
  })

  it('is used for every request', async () => {
    const seen: string[] = []
    await createTelegram({ token: BOT_TOKEN, apiUrl: 'https://relay.example/telegram/' }, undefined, through(['93.184.216.34'], seen)).send(message)
    expect(seen).toEqual(['https://relay.example/telegram/botTOKEN/sendMessage'])
    expect(bot.sent).toHaveLength(1)
  })

  it('is refused when its name leads into a private network, and Telegram\'s own then counts as not reachable', async () => {
    for (const addresses of [['10.0.0.1'], ['93.184.216.34', '127.0.0.1'], []]) {
      expect((await failure(createTelegram({ token: BOT_TOKEN, apiUrl: 'https://relay.example' }, undefined, through(addresses)).send(message))).kind).toBe('bad-address')
    }
    // What a filter answers for a name that it blocks.
    expect((await failure(createTelegram({ token: BOT_TOKEN }, undefined, through(['10.10.34.35'])).send(message))).kind).toBe('no-connection')
    expect(bot.sent).toEqual([])
  })

  it('is said to be wrong when something else answers there', async () => {
    bot.trouble.sendMessage = ['garbage']
    expect((await failure(createTelegram({ token: BOT_TOKEN, apiUrl: 'https://relay.example' }, undefined, through(['93.184.216.34'])).send(message))).kind).toBe('bad-address')
  })
})

it('only lets a test server use a stand-in, on this machine', () => {
  const env = { DATABASE_URL: 'x', HOJREH_URL: 'https://shop.example', HOJREH_SECRET_KEY: Buffer.alloc(32, 1).toString('base64') }
  expect(() => loadConfig({ ...env, HOJREH_TEST_TELEGRAM_URL: 'http://127.0.0.1:1' }, { dev: false })).toThrow('HOJREH_TEST_PAYMENTS=true')
  expect(() => loadConfig({ ...env, HOJREH_TEST_TELEGRAM_URL: 'https://api.example', HOJREH_TEST_PAYMENTS: 'true' }, { dev: false })).toThrow('http://127.0.0.1:port')
  expect(loadConfig({ ...env, HOJREH_TEST_TELEGRAM_URL: 'http://127.0.0.1:1', HOJREH_TEST_PAYMENTS: 'true' }, { dev: false }).telegramUrl).toBe('http://127.0.0.1:1')
})
