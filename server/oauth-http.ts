import { defineEventHandler, getRequestHeader, readRawBody, setResponseHeader, setResponseHeaders, setResponseStatus } from 'h3'
import type { H3Event } from 'h3'
import { OAuthError } from './auth/oauth'
import { visitorAddress } from './http'
import type { OperationError } from './operations/errors'
import { toOperationError } from './operations/runner'
import { limitKey } from './security/address'
import { createRateLimiter } from './security/rate-limit'

/** An endpoint that programs call without cookies. Errors have the form that OAuth clients expect. */
export function defineOAuth<Output>(options: { perMinute: number }, handler: (event: H3Event) => Promise<Output>) {
  const attempts = createRateLimiter({ limit: options.perMinute, windowMs: 60_000 })
  return defineEventHandler(async (event) => {
    setResponseHeaders(event, { 'cache-control': 'no-store', 'pragma': 'no-cache' })
    try {
      const wait = attempts.hit(limitKey(visitorAddress(event)))
      if (wait) {
        setResponseHeader(event, 'retry-after', wait)
        throw new OAuthError('temporarily_unavailable', 'Too many attempts', 429)
      }
      return await handler(event)
    }
    catch (error) {
      const known = error instanceof OAuthError ? error : fromOperation(toOperationError(error, event.path.split('?')[0]!))
      setResponseStatus(event, known.status)
      return { error: known.code, error_description: known.message } as never
    }
  })
}

const fromOperation = (error: OperationError) =>
  new OAuthError(error.code === 'invalid_input' ? 'invalid_request' : 'server_error', error.message, error.status)

/** A form body, the only kind the token endpoint takes. No parameter may come twice (RFC 6749, section 3.2). */
export async function readForm(event: H3Event): Promise<URLSearchParams> {
  if (!getRequestHeader(event, 'content-type')?.startsWith('application/x-www-form-urlencoded')) {
    throw new OAuthError('invalid_request', 'Send a form with content-type application/x-www-form-urlencoded')
  }
  if (getRequestHeader(event, 'transfer-encoding') || Number(getRequestHeader(event, 'content-length') ?? 0) > 16 * 1024) {
    throw new OAuthError('invalid_request', 'The request is too large')
  }
  const form = new URLSearchParams(await readRawBody(event) || '')
  if (new Set(form.keys()).size !== [...form.keys()].length) throw new OAuthError('invalid_request', 'A parameter is repeated')
  return form
}
