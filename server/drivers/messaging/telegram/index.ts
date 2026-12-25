import { request as requestPlain } from 'node:http'
import type { IncomingMessage, RequestOptions } from 'node:http'
import { request as requestSecure } from 'node:https'
import { isIP } from 'node:net'
import { z } from 'zod'
import { isPlainAddress, PLAIN_ADDRESS } from '../../../../shared/links'
import { secretField, secretsGoTo } from '../../../../shared/private-fields'
import { isPublicAddress, publicLookup } from '../../../security/public-address'
import type { Resolve } from '../../../security/public-address'
import { defineDriver } from '../../define'
import { MessagingError } from '../../types'
import type { OpenedLink } from '../../types'

const API = 'https://api.telegram.org'
const TIMEOUT = 10_000
/** A hundred of the longest messages fit, with what Telegram says about each. */
const MAX_ANSWER = 8 * 1024 * 1024
const MAX_TEXT = 4096
/** Telegram allows 20 (https://core.telegram.org/bots/faq). The rest is for test messages, and for what may have arrived. */
const GROUP_PER_MINUTE = 15
/** The longest wait that is believed, in seconds. After it one message is tried again, whatever was asked. */
const LONGEST_WAIT = 60 * 60
/** What `getUpdates` gives at most in one answer. */
const BATCH = 100

/** Anything else could change the address that it becomes a part of. */
const TOKEN = /^\d{3,20}:[\w-]{20,100}$/
/** `/start code` from the link, in a group with the name of the bot. */
const START = /^\/start(?:@\w+)? ([\w-]{16,64})$/

/** The refusals with the code 400 or 403 that end only when a person does something in Telegram. The words are nowhere documented. */
const GONE = /blocked|initiate conversation|chat not found|user not found|deactivated|not enough rights|have no rights|write_forbidden|peer_id_invalid|kicked|not a member|chat_restricted|chat_admin_required/i

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')

function isApiAddress(address: string): boolean {
  if (!isPlainAddress(address) || !URL.canParse(address)) return false
  const url = new URL(address)
  return url.protocol === 'https:' && !url.port && !url.search && !url.hash && (!isIP(hostOf(url)) || isPublicAddress(hostOf(url)))
}

interface Answer {
  ok: boolean
  result?: unknown
  error_code?: number
  description?: string
  parameters?: { retry_after?: number, migrate_to_chat_id?: number }
}

interface Update {
  update_id: number
  message?: {
    text?: string
    chat: { id: number, type: string, title?: string, first_name?: string, last_name?: string }
    from?: { is_bot?: boolean }
    /** Who is shown as the sender instead: the group itself for its anonymous administrators, whose `from` is a bot. */
    sender_chat?: { id: number }
  }
}

/** What tests replace. */
export interface TelegramNetwork {
  resolve?: Resolve
  request?: (url: URL, options: RequestOptions) => ReturnType<typeof requestSecure>
  timeoutMs?: number
}

/**
 * Telegram's Bot API (https://core.telegram.org/bots/api). The token is a part of every address, so the errors of the
 * network never leave this file: each failure becomes a new error whose words were written here.
 */
export function createTelegram(settings: { token: string, apiUrl?: string }, telegramUrl?: string, network: TelegramNetwork = {}) {
  const token = settings.token.trim()
  const own = settings.apiUrl?.replace(/\/+$/, '')
  const base = telegramUrl ?? (own || API)

  /** A filter in between often answers itself, or gives a private address for the name. For Telegram's own address that means it cannot be reached. */
  const strange = (message: string, maybeSent = false) => own && !telegramUrl
    ? new MessagingError('bad-address', message, { maybeSent })
    : new MessagingError('no-connection', message, { maybeSent })

  function ask(method: string, body: object): Promise<{ status: number, text: string }> {
    if (!TOKEN.test(token)) throw new MessagingError('bad-token', 'The token does not look like one from @BotFather')
    const url = new URL(`${base}/bot${token}/${method}`)
    // Node connects to a literal address without a lookup, so it has to be checked here.
    if (!telegramUrl && isIP(hostOf(url)) && !isPublicAddress(hostOf(url))) throw strange('The address of the API is not public')
    const data = Buffer.from(JSON.stringify(body))
    const send = network.request ?? (url.protocol === 'https:' ? requestSecure : requestPlain)
    return new Promise((resolve, reject) => {
      let connected = false
      const call = send(url, {
        method: 'POST',
        // A connection of its own: a shared one could have been opened before the address was checked.
        agent: false,
        ...!telegramUrl && { lookup: publicLookup(() => strange('The name of the API leads to no public address'), { resolve: network.resolve }) },
        signal: AbortSignal.timeout(network.timeoutMs ?? TIMEOUT),
        headers: { 'content-type': 'application/json', 'content-length': data.length, 'accept': 'application/json', 'accept-encoding': 'identity', 'user-agent': 'hojreh' },
      })
      const fail = (error: Error & { code?: unknown }) => {
        if (error instanceof MessagingError) return reject(error)
        const isSlow = error.name === 'AbortError' || error.name === 'TimeoutError'
        const code = typeof error.code === 'string' && /^[A-Z_]{2,40}$/.test(error.code) ? ` (${error.code})` : ''
        reject(new MessagingError('no-connection', isSlow ? 'Telegram did not answer in time' : `The connection to Telegram failed${code}`, { maybeSent: connected }))
      }
      call.on('socket', socket => socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => connected = true))
      call.on('error', fail)
      call.on('response', (response: IncomingMessage) => {
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size <= MAX_ANSWER) chunks.push(chunk)
          else response.destroy(new MessagingError('no-connection', 'The answer was too long', { maybeSent: true }))
        })
        response.on('error', fail)
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
      })
      call.end(data)
    })
  }

  async function call<Result>(method: string, body: object = {}): Promise<Result> {
    const { status, text } = await ask(method, body)
    let answer: Answer
    try {
      answer = JSON.parse(text) as Answer
      if (typeof answer?.ok !== 'boolean') throw new Error('another shape')
    }
    catch {
      // Telegram always answers in its own form, so this came from somebody in between.
      throw strange(`Something else than Telegram answered (HTTP ${status})`, true)
    }
    if (answer.ok) return answer.result as Result
    const code = Number(answer.error_code) || status
    const description = String(answer.description ?? '')
    const { retry_after: retryAfter, migrate_to_chat_id: movedTo } = answer.parameters ?? {}
    if (code === 401 || code === 404) throw new MessagingError('bad-token', 'Telegram does not know this token')
    if (code === 409) throw new MessagingError('in-use', 'Another program reads the messages of this bot')
    if (code === 429) throw new MessagingError('slow-down', 'Telegram asks to wait', { retryAfterSeconds: Math.min(Math.max(1, Math.ceil(Number(retryAfter) || 30)), LONGEST_WAIT) })
    if (movedTo) throw new MessagingError('gone', 'The group has another address now', { movedTo: String(movedTo) })
    const isChat = method === 'sendMessage'
    if (isChat && (code === 400 || code === 403) && GONE.test(description)) throw new MessagingError('gone', 'Telegram cannot deliver to this chat')
    if (code >= 500) throw new MessagingError('no-connection', `Telegram has a problem of its own (${code})`, { maybeSent: true })
    // Its words stay out: a relay may write anything there, such as the address with the token in some other form.
    if (isChat) throw new MessagingError('refused', `Telegram refused a message to this chat (${code})`)
    throw strange(`Telegram refused ${method} (${code})`)
  }

  return {
    maxText: MAX_TEXT,
    groupPerMinute: GROUP_PER_MINUTE,
    async send({ to, text, expiresAt, urgent }: { to: string, text: string, expiresAt: Date, urgent: boolean }) {
      if (expiresAt <= new Date()) return { id: '', status: 'expired' as const }
      // Without `parse_mode`, so nothing in the text has a meaning.
      const { message_id: id } = await call<{ message_id: number }>('sendMessage', {
        chat_id: to, text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text, disable_notification: !urgent, link_preview_options: { is_disabled: true },
      })
      return { id: String(id), status: 'sent' as const }
    },
    connect: {
      async account() {
        const { id, username } = await call<{ id: number, username: string }>('getMe')
        if (!/^\w{3,64}$/.test(String(username))) throw strange('Something else than Telegram answered')
        return { id: String(id), name: username }
      },
      link: (account: string, code: string, target: 'person' | 'group') => `https://t.me/${account}?${target === 'group' ? 'startgroup' : 'start'}=${code}`,
      async opened(after: number | null) {
        const updates = await call<Update[]>('getUpdates', { ...after !== null && { offset: after }, limit: BATCH, timeout: 0, allowed_updates: ['message'] })
        if (!Array.isArray(updates)) throw strange('Something else than Telegram answered')
        const links = updates.flatMap(({ message }): OpenedLink[] => {
          const code = START.exec(message?.text ?? '')?.[1]
          if (!message || !code || (message.from?.is_bot && message.sender_chat?.id !== message.chat.id)) return []
          const { id, type, title, first_name: first, last_name: last } = message.chat
          const target = type === 'private' ? 'person' : type === 'group' || type === 'supergroup' ? 'group' : null
          return target ? [{ code, address: String(id), target, name: target === 'group' ? title ?? '' : [first, last].filter(Boolean).join(' ') }] : []
        })
        return { links, next: updates.length ? Math.max(...updates.map(update => update.update_id)) + 1 : after, more: updates.length === BATCH }
      },
    },
  }
}

export const telegram = defineDriver({
  kind: 'messaging',
  id: 'telegram',
  name: { fa: 'تلگرام', en: 'Telegram' },
  capabilities: ['connect'],
  settings: z.strictObject({
    token: secretField('Token of the shop\'s own bot, from @BotFather', { max: 200 }),
    apiUrl: secretsGoTo(z.string().max(200).refine(isApiAddress, `${PLAIN_ADDRESS}. It must start with https:// and lead to a public server, without a port, ? or #`).optional()
      .describe('Another address of the Bot API, for a server that cannot reach api.telegram.org. Whoever runs it can read the token and every message')),
  }),
  create: ({ token, apiUrl }, { telegramUrl }) => createTelegram({ token, apiUrl }, telegramUrl),
})
