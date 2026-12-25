import type { IncomingMessage, Server } from 'node:http'

/** For the panel, and for agents. The proxy in `compose.yaml` has a larger limit for both too. */
const UPLOAD_PATHS = new Set(['/api/panel/media', '/api/upload'])

/** 200 MB in this time needs about half a megabit per second. */
const UPLOAD_MS = 60 * 60 * 1000
const OTHER_BODY_MS = 60 * 1000
const HEADERS_MS = 30 * 1000

/**
 * Node ends every request that takes longer than five minutes to arrive, which cuts off a large video on a slow
 * line. The limit belongs to the whole server, so it is raised here and every other address gets a stricter one
 * of its own: nobody can hold connections open for long by sending a body bit by bit.
 */
export function limitRequest(request: IncomingMessage): void {
  const { server } = request.socket as typeof request.socket & { server?: Server }
  if (server && server.requestTimeout !== UPLOAD_MS) {
    server.headersTimeout = HEADERS_MS
    server.requestTimeout = UPLOAD_MS
  }
  const hasBody = 'transfer-encoding' in request.headers || Number(request.headers['content-length'] ?? 0) > 0
  if (!hasBody || UPLOAD_PATHS.has(request.url?.split('?')[0] ?? '')) return
  const timer = setTimeout(() => request.complete || request.destroy(), OTHER_BODY_MS)
  request.once('close', () => clearTimeout(timer))
}
