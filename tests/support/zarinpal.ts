import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export const MERCHANT = '11111111-2222-4333-8444-555555555555'

interface Session {
  authority: string
  amount: number
  callback: string
  status: 'IN_BANK' | 'PAID' | 'VERIFIED' | 'FAILED' | 'REVERSED'
  ref: number
}

/**
 * Behaves like Zarinpal's documented API, version 4, on this machine: request, StartPay, inquiry, verify and
 * unVerified. Nothing here
 * proves that the real one behaves like its documents. `trouble` makes the next calls of a method fail.
 */
export async function startZarinpal(port = 0) {
  const sessions = new Map<string, Session>()
  const calls: { method: string, body: Record<string, unknown> }[] = []
  /** By method: `error` answers 502, `garbage` something else than JSON, `lost` handles it and never answers, a number is an error code. */
  const trouble: Record<string, ('error' | 'garbage' | 'lost' | number)[]> = {}
  let nextRef = 201

  const failed = (code: number) => ({ data: [], errors: { message: 'From the fake', code, validations: [] } })
  const success = (data: object) => ({ data: { code: 100, message: 'Success', ...data }, errors: [] })

  function answer(method: string, body: Record<string, unknown>): object {
    if (body.merchant_id !== MERCHANT) return failed(-10)
    if (method === 'request') {
      if (!Number.isInteger(body.amount) || body.currency !== 'IRR' || !body.description || !URL.canParse(String(body.callback_url))) return failed(-9)
      const authority = `A${randomBytes(20).toString('hex').slice(0, 35)}`
      sessions.set(authority, { authority, amount: body.amount as number, callback: String(body.callback_url), status: 'IN_BANK', ref: nextRef++ })
      return success({ authority, fee_type: 'Merchant', fee: 100 })
    }
    if (method === 'unVerified') {
      const paid = [...sessions.values()].filter(session => session.status === 'PAID')
      return success({ authorities: paid.map(({ authority, amount, callback }) => ({ authority, amount, callback_url: callback, referer: '/', date: '2026-12-01 12:00:00' })) })
    }
    const session = sessions.get(String(body.authority))
    if (method === 'inquiry') {
      return session ? success({ status: session.status }) : { message: 'Invalid authority', errors: { authority: ['Invalid authority.', '-54'] } }
    }
    if (method === 'verify') {
      if (!session) return failed(-54)
      if (session.status === 'IN_BANK' || session.status === 'FAILED') return failed(-51)
      if (session.amount !== body.amount) return failed(-50)
      const code = session.status === 'PAID' ? 100 : 101
      session.status = 'VERIFIED'
      return success({ code, message: 'Verified', card_hash: 'ABC', card_pan: '502229******5995', ref_id: session.ref, fee_type: 'Merchant', fee: 0 })
    }
    return failed(-9)
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://127.0.0.1')
    const authority = /^\/pg\/StartPay\/(\w+)$/.exec(url.pathname)?.[1]
    if (authority) {
      const session = sessions.get(authority)
      const choice = url.searchParams.get('choice')
      if (session && choice) {
        session.status = choice === 'pay' ? 'PAID' : 'FAILED'
        const back = new URL(session.callback)
        back.searchParams.set('Authority', authority)
        back.searchParams.set('Status', choice === 'pay' ? 'OK' : 'NOK')
        response.writeHead(302, { location: back.href }).end()
        return
      }
      response.writeHead(session ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!DOCTYPE html><meta name="viewport" content="width=device-width"><title>Fake bank</title><h1>Fake bank</h1>
        <p id="amount">${session?.amount} IRR</p><p><a id="pay" href="?choice=pay">Pay</a></p><p><a id="cancel" href="?choice=cancel">Cancel</a></p>`)
      return
    }
    const method = /^\/pg\/v4\/payment\/(\w+)\.json$/.exec(url.pathname)?.[1] ?? ''
    let text = ''
    for await (const chunk of request) text += chunk
    const body = JSON.parse(text || '{}') as Record<string, unknown>
    calls.push({ method, body })
    const problem = trouble[method]?.shift()
    if (problem === 'error') return void response.writeHead(502).end('Bad gateway')
    if (problem === 'garbage') return void response.writeHead(200).end('<html>maintenance</html>')
    const result = typeof problem === 'number' ? failed(problem) : answer(method, body)
    if (problem === 'lost') return void request.socket.destroy()
    response.writeHead('errors' in result && !Array.isArray(result.errors) ? 422 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const find = (reference: string) => sessions.get(reference.split('/').at(-1)!)!
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    trouble,
    /** What the customer does at the bank. Takes the authority or the address of the page. */
    pay: (reference: string) => { find(reference).status = 'PAID' },
    decline: (reference: string) => { find(reference).status = 'FAILED' },
    session: find,
    async stop() {
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}
