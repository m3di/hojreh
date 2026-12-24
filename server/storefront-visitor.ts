import { getCookie, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { visitorAddress } from './http'
import { BASKET_DAYS } from './operations/orders/basket'
import type { BasketView } from './operations/orders/basket'
import { OperationError } from './operations/errors'
import type { PaymentServices } from './payments'
import { getConfig, getDb, getDriver, getSecretBox, runOperation } from './runtime'
import { connectionOf, limitKey } from './security/address'
import { createRateLimiter } from './security/rate-limit'

const secure = () => getConfig().url.startsWith('https:')
const cookieName = () => secure() ? '__Host-hojreh-basket' : 'hojreh-basket'
/** Only the number of pieces, for the basket button. Scripts can read it, so pages need no request for it. */
const COUNT = 'hojreh-basket-count'

export const basketToken = (event: H3Event) => getCookie(event, cookieName())?.slice(0, 200) || null

const keep = { sameSite: 'lax', path: '/', maxAge: BASKET_DAYS * 24 * 60 * 60 } as const

export function keepBasket(event: H3Event, token: string): void {
  setCookie(event, cookieName(), token, { ...keep, httpOnly: true, secure: secure() })
}

/** Brings the number on the basket button up to date with an answer. */
export function countBasket(event: H3Event, count: number): void {
  setCookie(event, COUNT, String(count), { ...keep, secure: secure(), maxAge: count ? keep.maxAge : 0 })
}

/** Answers with a changed basket. */
export function sendBasket(event: H3Event, basket: BasketView): BasketView {
  const token = basketToken(event)
  if (token) keepBasket(event, token)
  countBasket(event, basket.count)
  return basket
}

const MINUTE = 60 * 1000
/**
 * Many customers of a mobile network share one address, so these limits per address only stop programs. What must not be
 * guessed also has a limit of its own, by basket or order.
 */
const limits = {
  basket: createRateLimiter({ limit: 300, windowMs: MINUTE }),
  discount: createRateLimiter({ limit: 60, windowMs: 10 * MINUTE }),
  discountOfBasket: createRateLimiter({ limit: 15, windowMs: 10 * MINUTE }),
  checkout: createRateLimiter({ limit: 40, windowMs: 10 * MINUTE }),
  checkoutOfBasket: createRateLimiter({ limit: 10, windowMs: 10 * MINUTE }),
  find: createRateLimiter({ limit: 30, windowMs: 15 * MINUTE }),
  findOrder: createRateLimiter({ limit: 8, windowMs: 15 * MINUTE }),
  order: createRateLimiter({ limit: 240, windowMs: MINUTE }),
  pay: createRateLimiter({ limit: 60, windowMs: 10 * MINUTE }),
  payOrder: createRateLimiter({ limit: 10, windowMs: 10 * MINUTE }),
  paymentReturn: createRateLimiter({ limit: 60, windowMs: MINUTE }),
}

/** Counts one attempt, by the visitor's address unless `key` says otherwise, and refuses when there were too many. */
export function limitVisitor(event: H3Event, what: keyof typeof limits, key: string = limitKey(event.context.visitorAddress ?? visitorAddress(event))): void {
  const wait = limits[what].hit(key)
  if (wait) throw new OperationError('rate_limited', 'Too many attempts', { retryAfterSeconds: wait })
}

/** Stands for the visitor's connection in the limit of unpaid orders. The address itself is never stored. */
export function sourceOf(event: H3Event): string | null {
  const connection = connectionOf(visitorAddress(event))
  return connection && getSecretBox().sign('visitor-address', connection)
}

export function paymentServices(): PaymentServices {
  return { db: getDb(), run: runOperation, url: getConfig().url, driver: (id, options) => getDriver('payment', id, options) }
}
