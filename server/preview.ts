import { getCookie, setCookie, setResponseHeaders } from 'h3'
import type { H3Event } from 'h3'
import type { AnyOperation } from './operations/define'
import { VISITOR } from './operations/actor'
import { OperationError } from './operations/errors'
import { getPreviewShop } from './operations/theme/preview'
import { getConfig, runOperation } from './runtime'

const secure = () => getConfig().url.startsWith('https:')
const cookieName = () => secure() ? '__Host-hojreh-preview' : 'hojreh-preview'

function keepPreview(event: H3Event, token: string, maxAge?: number): void {
  setCookie(event, cookieName(), token, { httpOnly: true, sameSite: 'lax', secure: secure(), path: '/', maxAge })
}

export const endPreview = (event: H3Event) => keepPreview(event, '', 0)

/** The token in a preview link, which is what somebody just opened. */
export const linkedPreview = (event: H3Event) => event.context.previewLink || null

/** The preview this request is part of, from the cookie that opening its link left. */
export const previewToken = (event: H3Event) => getCookie(event, cookieName()) ?? null

/** A preview must stay with whoever has the link: out of caches, search engines and other sites' logs. */
export function markPreview(event: H3Event): void {
  setResponseHeaders(event, {
    'cache-control': 'private, no-store',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
  })
}

/** Null when the link has expired. */
export async function runPreview<Operation extends AnyOperation>(operation: Operation, input: unknown) {
  try {
    return await runOperation(operation, input, VISITOR) as Awaited<ReturnType<Operation['run']>>
  }
  catch (error) {
    if (error instanceof OperationError && error.code === 'not_found') return null
    throw error
  }
}

/** Starts the preview behind a link. False when the link no longer works, so nobody takes the live shop for the draft. */
export async function openPreview(event: H3Event, token: string): Promise<boolean> {
  markPreview(event)
  const works = await runPreview(getPreviewShop, { token: token.slice(0, 200) }) !== null
  if (works) keepPreview(event, token)
  else endPreview(event)
  return works
}

/** The shop with the draft, when this request is part of a preview. An old cookie is simply removed. */
export async function previewShop(event: H3Event) {
  const token = previewToken(event)
  if (!token) return null
  markPreview(event)
  const shop = await runPreview(getPreviewShop, { token: token.slice(0, 200) })
  if (!shop) endPreview(event)
  return shop
}
