import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export const BOT_TOKEN = '123456789:AAFakeTokenOnlyForTests_abcdefghijk'

type Trouble = 'error' | 'garbage' | 'lost' | 'silent' | { code: number, description?: string, parameters?: object }

/**
 * Behaves like Telegram's Bot API as documented, on this machine: getMe, getUpdates and sendMessage. Nothing here proves that
 * the real one behaves like its documents. `trouble` makes the next calls of a method fail: `error` answers 502, `garbage` a page,
 * `lost` does it and never answers, `silent` never answers and does nothing.
 */
export async function startTelegram(port = 0) {
  const calls: { method: string, body: Record<string, unknown> }[] = []
  const sent: { chat: string, text: string, quiet: boolean }[] = []
  const trouble: Record<string, Trouble[]> = {}
  /** Chats that refuse, with the words of Telegram, or that moved. */
  const chats: Record<string, { code: number, description: string, parameters?: object }> = {}
  const state = { token: BOT_TOKEN, username: 'sample_shop_bot', isInUse: false }
  let updates: { update_id: number, message: object }[] = []
  let nextUpdate = 1000

  const failed = (code: number, description: string, parameters?: object) => ({ ok: false, error_code: code, description, ...parameters && { parameters } })

  function answer(method: string, body: Record<string, unknown>): { ok: boolean, error_code?: number } {
    const result = (value: unknown) => ({ ok: true, result: value })
    if (method === 'getMe') return result({ id: 123456789, is_bot: true, first_name: 'Sample', username: state.username })
    if (method === 'getUpdates') {
      if (state.isInUse) return failed(409, 'Conflict: can\'t use getUpdates method while webhook is active')
      if (body.offset !== undefined) updates = updates.filter(update => update.update_id >= Number(body.offset))
      return result(updates.slice(0, Number(body.limit)))
    }
    if (method === 'sendMessage') {
      const chat = String(body.chat_id)
      if (chats[chat]) return failed(chats[chat].code, chats[chat].description, chats[chat].parameters)
      if (!body.text || String(body.text).length > 4096) return failed(400, 'Bad Request: message is too long')
      sent.push({ chat, text: String(body.text), quiet: body.disable_notification === true })
      return result({ message_id: sent.length, chat: { id: Number(chat) }, text: body.text })
    }
    return failed(404, 'Not Found')
  }

  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const [, token, method = ''] = /^\/bot([^/]+)\/(\w+)$/.exec(request.url!) ?? []
    const body = JSON.parse(text || '{}') as Record<string, unknown>
    calls.push({ method, body })
    const problem = trouble[method]?.shift()
    if (problem === 'silent') return
    if (problem === 'error') return void response.writeHead(502).end('Bad gateway')
    if (problem === 'garbage') return void response.writeHead(200).end('<html>blocked</html>')
    const result = typeof problem === 'object'
      ? failed(problem.code, problem.description ?? 'From the stand-in', problem.parameters)
      : token === state.token ? answer(method, body) : failed(401, 'Unauthorized')
    if (problem === 'lost') return void request.socket.destroy()
    response.writeHead(result.error_code ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const write = (chat: object, text: string, from: object = {}) => void updates.push({ update_id: nextUpdate++, message: { message_id: nextUpdate, chat, from: { id: 1, is_bot: false }, text, ...from } })

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls, sent, trouble, chats, state,
    /** Somebody writes to the bot. */
    say: (chat: number, text: string, name = 'Somebody') => write({ id: chat, type: 'private', first_name: name }, text),
    /** Somebody opens a link of the shop and presses Start, or chooses a group. `from` is who Telegram says it was. */
    open(link: string, chat: number, name: string, from: object = {}) {
      const { searchParams } = new URL(link)
      const group = searchParams.get('startgroup')
      if (group) write({ id: chat, type: 'supergroup', title: name }, `/start@${state.username} ${group}`, from)
      else write({ id: chat, type: 'private', first_name: name }, `/start ${searchParams.get('start')}`)
    },
    async stop() {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}
