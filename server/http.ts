import { createError, defineEventHandler, getCookie, getRequestHeader, getRequestIP, readRawBody, setCookie, setResponseHeader, setResponseStatus } from 'h3'
import type { EventHandlerRequest, H3Event } from 'h3'
import { readSession, SESSION_DAYS } from './auth/sessions'
import type { StaffActor } from './auth/sessions'
import { OperationError } from './operations/errors'
import { toOperationError } from './operations/runner'
import { getConfig, getDb } from './runtime'

/**
 * A JSON endpoint. Failures become `{ error: { code, message, details } }` with the matching status, and
 * unexpected ones are logged without their data.
 */
export function defineApi<Output>(handler: (event: H3Event<EventHandlerRequest>) => Promise<Output>) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'cache-control', 'no-store')
    try {
      return await handler(event)
    }
    catch (error) {
      const failure = toOperationError(error, event.path.split('?')[0]!)
      const wait = failure.details?.retryAfterSeconds
      if (typeof wait === 'number') setResponseHeader(event, 'retry-after', wait)
      setResponseStatus(event, failure.status)
      return { error: failure.toJSON() } as never
    }
  })
}

const MAX_JSON_BYTES = 1024 * 1024

/** A form sent by a page without a script. Middleware has checked that the page is one of ours. */
export async function readForm(event: H3Event): Promise<Record<string, string>> {
  if (getRequestHeader(event, 'transfer-encoding') || Number(getRequestHeader(event, 'content-length') ?? 0) > 10_000) {
    throw new OperationError('invalid_input', 'The request is too large')
  }
  return Object.fromEntries(new URLSearchParams(await readRawBody(event) || ''))
}

/** The JSON body as unknown data. Requiring the JSON type also rules out cross-site HTML forms. */
export async function readJson(event: H3Event): Promise<Record<string, unknown>> {
  if (!getRequestHeader(event, 'content-type')?.startsWith('application/json')) {
    throw new OperationError('invalid_input', 'Send JSON with content-type application/json')
  }
  // A chunked body does not say how large it will be, so it is refused as well.
  if (getRequestHeader(event, 'transfer-encoding') || Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_JSON_BYTES) {
    throw new OperationError('invalid_input', 'The request is too large')
  }
  try {
    const body: unknown = JSON.parse(await readRawBody(event) || '{}')
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return body as Record<string, unknown>
  }
  catch { /* Reported below, without echoing the body. */ }
  throw new OperationError('invalid_input', 'The body must be a JSON object')
}

export function visitorAddress(event: H3Event): string {
  if (!getConfig().trustProxy) return getRequestIP(event) ?? 'unknown'
  // The last entry is the one our own proxy added; earlier ones can be invented by the client.
  const forwarded = getRequestHeader(event, 'x-forwarded-for')?.split(',').at(-1)?.trim()
  return forwarded || getRequestIP(event) || 'unknown'
}

// Session cookie

const secureCookies = () => getConfig().url.startsWith('https:')
/** `__Host-` makes browsers refuse the cookie from another host or without HTTPS. */
const cookieName = () => secureCookies() ? '__Host-hojreh-session' : 'hojreh-session'

export function setSessionCookie(event: H3Event, token: string): void {
  setCookie(event, cookieName(), token, {
    httpOnly: true, sameSite: 'lax', secure: secureCookies(), path: '/', maxAge: SESSION_DAYS * 24 * 60 * 60,
  })
}

export function clearSessionCookie(event: H3Event): void {
  setCookie(event, cookieName(), '', { httpOnly: true, sameSite: 'lax', secure: secureCookies(), path: '/', maxAge: 0 })
}

export const sessionToken = (event: H3Event) => getCookie(event, cookieName())

/** The signed-in staff member, or null. */
export async function currentStaff(event: H3Event): Promise<StaffActor | null> {
  const token = sessionToken(event)
  return token ? readSession(getDb(), token) : null
}

export async function requireStaff(event: H3Event): Promise<StaffActor> {
  const actor = await currentStaff(event)
  if (!actor) throw new OperationError('unauthenticated', 'Sign in first')
  return actor
}

// Cross-site requests

/**
 * True when a browser says the request comes from this shop. Every browser sends Origin with a
 * state-changing request, so a missing one is refused too.
 */
export function isSameOrigin(event: H3Event): boolean {
  const origin = getRequestHeader(event, 'origin')
  if (!origin) return false
  if (origin === getConfig().url) return true
  // The same server under another name, such as localhost. A foreign page cannot forge Host.
  const host = getRequestHeader(event, 'host')
  return !!host && URL.canParse(origin) && new URL(origin).host === host
}

export function forbiddenOrigin() {
  return createError({ statusCode: 403, statusMessage: 'Cross-site request refused' })
}
