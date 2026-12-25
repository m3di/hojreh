import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gt, inArray, lt, max, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Permission } from '../../shared/permissions'
import type { Database, Transaction } from '../db/client'
import { mcpConnections, mcpTokens, oauthClients, oauthCodes, staff } from '../db/schema'
import { defaultScopes, isPrivateScope, offeredScopes } from '../mcp/scopes'
import { OperationError } from '../operations/errors'
import { writeAudit } from '../operations/runner'
import { hashToken, newToken } from '../security/tokens'
import { DocumentUnreachable, fetchClientDocument, isDocumentAddress, KNOWN_DOCUMENTS } from './client-document'
import { endConnection, insertConnection, mcpResource } from './connections'
import type { StaffActor } from './sessions'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const CODE_LIFE = 5 * MINUTE
const ACCESS_LIFE = 60 * MINUTE
/** Counted from the last refresh, so an agent in use stays connected. */
const REFRESH_LIFE = 60 * DAY
/**
 * How long the refresh token just replaced still works: for a client that refreshed twice at once, or lost the
 * answer. A thief can use this moment too, but then two tokens of one generation exist, and the second one to be
 * used later ends the connection as before.
 */
const REFRESH_GRACE = 10 * 1000
/** Anyone may register a client. Above this number, the oldest that nobody let in make room for new ones. */
const MAX_CLIENTS = 1000
const YOUNG_CLIENT = 60 * MINUTE
/** Never more than this. Then the network with the most unused ones gives up its oldest, however young. */
const MOST_CLIENTS = 5000
/** Registrations that may wait for their turn. */
const MAX_REGISTERING = 20

/** Clients registered before `before` that no connection and no sign-in uses. */
export const unusedClients = (db: Database | Transaction, before: Date) => and(
  lt(oauthClients.createdAt, before),
  notExists(db.select().from(mcpConnections).where(eq(mcpConnections.clientId, oauthClients.id))),
  notExists(db.select().from(oauthCodes).where(and(eq(oauthCodes.clientId, oauthClients.id), gt(oauthCodes.expiresAt, new Date())))),
)

/** An error of the token and registration endpoints, in the form RFC 6749 and RFC 7591 give it. */
export class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message) }
}

export interface OAuthClient {
  id: string
  name: string
  redirectUris: string[]
  /** The site that vouches for the client by hosting its document. Null when it registered itself. */
  host: string | null
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const isLoopback = (url: URL) => url.protocol === 'http:' && LOOPBACK.has(url.hostname)

function isAllowedRedirect(uri: string): boolean {
  if (uri.length > 1000 || !URL.canParse(uri)) return false
  const url = new URL(uri)
  return (url.protocol === 'https:' || isLoopback(url)) && !url.username && !url.password && !uri.includes('#')
}

/**
 * Exact comparison. Only the port of a loopback address may differ, because programs on a person's own computer
 * take whichever port is free (RFC 8252, section 7.3).
 */
export function matchesRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true
  if (!isAllowedRedirect(asked)) return false
  const [a, b] = [new URL(registered), new URL(asked)]
  if (!isLoopback(a) || !isLoopback(b) || !b.port) return false
  b.port = a.port
  return a.href === b.href
}

/** A name chosen by a stranger: one short line, without characters that hide or reorder text. */
const cleanName = (name: string) => name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 80)

const clientMetadata = z.object({
  client_name: z.string().max(500).transform(cleanName).optional(),
  redirect_uris: z.array(z.string()).min(1).max(10),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).max(20).optional(),
})

/**
 * Whether a client can do without a secret or a key of its own, which is all that this server offers. When a document lists its methods,
 * the single one is only what the client likes best: ChatGPT prefers a key and also takes `none`.
 */
const canBePublic = (client: z.output<typeof clientMetadata>) =>
  (client.token_endpoint_auth_methods_supported ?? [client.token_endpoint_auth_method ?? 'none']).includes('none')

const authorizeParams = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1).max(1000),
  redirect_uri: z.string().min(1).max(1000),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal('S256'),
  resource: z.string().max(1000).optional(),
  scope: z.string().max(2000).optional(),
  state: z.string().max(4000).optional(),
})

export function createOAuth(db: Database, options: { url: string, fetchDocument?: (id: string) => Promise<unknown> }) {
  const { url } = options
  const fetchDocument = options.fetchDocument ?? fetchClientDocument
  const resource = mcpResource(url)
  const documents = new Map<string, { client: OAuthClient, until: number }>()

  const isOurResource = (value: string) => URL.canParse(value) && new URL(value).href === resource

  async function clientFromDocument(id: string): Promise<OAuthClient> {
    const cached = documents.get(id)
    if (cached && cached.until > Date.now()) return cached.client
    let document: unknown
    try {
      document = await fetchDocument(id)
    }
    catch (error) {
      if (!(error instanceof DocumentUnreachable)) throw error
      document = Object.hasOwn(KNOWN_DOCUMENTS, id) ? KNOWN_DOCUMENTS[id] : null
      if (!document) throw new OperationError('invalid_input', 'The app\'s description could not be read from its address', { reason: 'client_unreachable' })
    }
    const parsed = clientMetadata.extend({ client_id: z.literal(id) }).safeParse(document)
    const name = parsed.data?.client_name
    if (!parsed.success || !name || !canBePublic(parsed.data)) {
      throw new OperationError('invalid_input', 'The app\'s description is not valid', { reason: 'client_invalid' })
    }
    const client = { id, name, redirectUris: parsed.data.redirect_uris.filter(isAllowedRedirect), host: new URL(id).host }
    if (documents.size >= 100) documents.clear()
    documents.set(id, { client, until: Date.now() + 5 * MINUTE })
    return client
  }

  async function findClient(id: string): Promise<OAuthClient> {
    if (isDocumentAddress(id)) return clientFromDocument(id)
    const [row] = await db.select().from(oauthClients).where(eq(oauthClients.id, id))
    if (!row) throw new OperationError('not_found', 'This app is not registered here. Remove the connection in the app and add it again', { reason: 'client_unknown' })
    return { id, name: row.name, redirectUris: row.redirectUris, host: null }
  }

  function answerUrl(redirectUri: string, state: string | undefined, values: Record<string, string>): string {
    const target = new URL(redirectUri)
    for (const [key, value] of Object.entries({ ...values, ...(state !== undefined && { state }), iss: url })) {
      target.searchParams.set(key, value)
    }
    return target.href
  }

  /**
   * Checks an authorization request. Nothing here redirects by itself: until a person has agreed, the address
   * is only a stranger's wish, so even an error is shown on our own page.
   */
  async function check(input: unknown) {
    const refuse = (message: string, reason: string) => new OperationError('invalid_input', message, { reason })
    const { client_id: id, redirect_uri: redirectUri } = (input ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || typeof redirectUri !== 'string') throw refuse('client_id and redirect_uri are required', 'request_invalid')
    const client = await findClient(id)
    if (!client.redirectUris.some(registered => matchesRedirect(registered, redirectUri))) {
      throw refuse('The return address is not one the app registered', 'redirect_mismatch')
    }
    const parsed = authorizeParams.safeParse(input)
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0])
      throw refuse(`${field} is missing or not supported. Send response_type=code with an S256 code_challenge`, 'request_invalid')
    }
    if (parsed.data.resource !== undefined && !isOurResource(parsed.data.resource)) {
      throw refuse(`This server issues tokens only for ${resource}`, 'resource_mismatch')
    }
    return { client, params: parsed.data }
  }

  async function issueTokens(tx: Transaction, connectionId: string, scopes: Permission[], now: number, generation = 0) {
    const access = newToken('at')
    const refresh = newToken('rt')
    await tx.insert(mcpTokens).values([
      { tokenHash: hashToken(access), connectionId, kind: 'access', resource, expiresAt: new Date(now + ACCESS_LIFE) },
      { tokenHash: hashToken(refresh), connectionId, kind: 'refresh', generation, resource, expiresAt: new Date(now + REFRESH_LIFE) },
    ])
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_LIFE / 1000, refresh_token: refresh, scope: scopes.join(' ') }
  }

  /** A code or refresh token came twice, so someone has a copy. Which one is the thief is unknown: end both. */
  async function endStolen(tx: Transaction, connectionId: string, what: string) {
    const reason = `${what} was used twice`
    if (await endConnection(tx, connectionId, { now: new Date(), label: `system: ${reason}` })) {
      await writeAudit(tx, 'connections.revoke', { type: 'system', reason }, [{ target: `connection/${connectionId}` }])
    }
  }

  // The transactions below return a refusal instead of throwing it, because what they noticed must be saved.
  const refusal = (message: string) => new OAuthError('invalid_grant', message)

  async function exchangeCode(form: URLSearchParams) {
    const verifier = form.get('code_verifier') ?? ''
    const now = Date.now()
    return db.transaction(async (tx) => {
      const [code] = await tx.select().from(oauthCodes)
        .where(eq(oauthCodes.codeHash, hashToken(form.get('code') ?? ''))).for('update')
      if (!code) return refusal('The code is not valid')
      if (code.usedAt) {
        if (code.connectionId) await endStolen(tx, code.connectionId, 'an authorization code')
        return refusal('The code was already used')
      }
      const save = (connectionId: string | null) => tx.update(oauthCodes)
        .set({ usedAt: new Date(now), connectionId }).where(eq(oauthCodes.codeHash, code.codeHash))
      const redirectUri = form.get('redirect_uri')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const problems = [
        code.expiresAt.getTime() <= now && 'The code has expired',
        code.clientId !== form.get('client_id') && 'The code belongs to another client',
        redirectUri !== null && redirectUri !== code.redirectUri && 'redirect_uri differs from the authorization request',
        challenge !== code.codeChallenge && 'code_verifier does not match',
      ]
      const wrong = problems.find(Boolean) || null
      const [person] = await tx.select().from(staff).where(eq(staff.id, code.staffId))
      if (wrong || !person || person.disabledAt) {
        await save(null)
        return refusal(wrong ?? 'The account can no longer sign in')
      }
      const id = await insertConnection(tx, {
        staffId: person.id, kind: 'oauth', clientId: code.clientId, name: code.clientName, scopes: code.scopes,
        expiresAt: new Date(now + REFRESH_LIFE),
      })
      await save(id)
      await writeAudit(tx, 'connections.create', { type: 'staff', staffId: person.id, name: person.name, role: person.role }, [
        { target: `connection/${id}`, after: { app: code.clientName, scopes: code.scopes } },
      ])
      return issueTokens(tx, id, code.scopes, now)
    })
  }

  async function refresh(form: URLSearchParams) {
    const tokenHash = hashToken(form.get('refresh_token') ?? '')
    const find = () => and(eq(mcpTokens.tokenHash, tokenHash), eq(mcpTokens.kind, 'refresh'))
    return db.transaction(async (tx) => {
      const [sent] = await tx.select().from(mcpTokens).where(find())
      // One refresh of a connection at a time. The token is read again, as it is once the others are done.
      const [connection] = sent
        ? await tx.select().from(mcpConnections).where(eq(mcpConnections.id, sent.connectionId)).for('update')
        : []
      const [token] = await tx.select().from(mcpTokens).where(find())
      if (!token || !connection || connection.revokedAt || connection.clientId !== form.get('client_id')) {
        return refusal('The refresh token is not valid')
      }
      const now = Date.now()
      const family = and(eq(mcpTokens.connectionId, connection.id), eq(mcpTokens.kind, 'refresh'))
      const [newest] = await tx.select({ generation: max(mcpTokens.generation) }).from(mcpTokens).where(family)
      const isPrevious = token.generation === newest!.generation! - 1
      if (token.usedAt && !(isPrevious && now - token.usedAt.getTime() <= REFRESH_GRACE)) {
        await endStolen(tx, connection.id, 'a refresh token')
        return refusal('The refresh token was already used, so the connection was ended. Sign in again')
      }
      const [person] = await tx.select({ disabledAt: staff.disabledAt }).from(staff).where(eq(staff.id, connection.staffId))
      if (token.expiresAt.getTime() <= now || token.resource !== resource || !person || person.disabledAt) {
        return refusal('The refresh token has expired')
      }
      const asked = form.get('scope')?.split(' ').filter(Boolean) ?? []
      if (asked.some(scope => !connection.scopes.includes(scope as Permission))) {
        return new OAuthError('invalid_scope', 'A refresh cannot add scopes')
      }
      if (!token.usedAt) {
        // The whole generation: of several tokens given out at the same moment only one can go on.
        await tx.update(mcpTokens).set({ usedAt: new Date(now) }).where(and(family, eq(mcpTokens.generation, token.generation)))
      }
      await tx.update(mcpConnections).set({ expiresAt: new Date(now + REFRESH_LIFE) }).where(eq(mcpConnections.id, connection.id))
      return issueTokens(tx, connection.id, connection.scopes, now, token.generation + 1)
    })
  }

  /**
   * Makes room for a new client, so that a flood neither fills the disk nor keeps others from registering: whoever sends
   * it pushes out their own. Returns false when every client is in use, which takes that many sign-ins of staff.
   */
  async function makeRoom(tx: Transaction, now: number): Promise<boolean> {
    const spare = await tx.$count(oauthClients) - MAX_CLIENTS + 1
    if (spare <= 0) return true
    const isUnused = (before: number) => unusedClients(tx, new Date(before))
    // Never a young one: somebody may be signing in with it right now.
    const oldest = tx.select({ id: oauthClients.id }).from(oauthClients)
      .where(isUnused(now - YOUNG_CLIENT)).orderBy(asc(oauthClients.createdAt)).limit(spare)
    await tx.delete(oauthClients).where(inArray(oauthClients.id, oldest))
    const excess = await tx.$count(oauthClients) - MOST_CLIENTS + 1
    if (excess <= 0) return true
    const crowded = tx.select({ id: oauthClients.id }).from(oauthClients).where(isUnused(now + MINUTE))
      .orderBy(desc(sql`count(*) over (partition by ${oauthClients.source})`), asc(oauthClients.createdAt)).limit(excess)
    await tx.delete(oauthClients).where(inArray(oauthClients.id, crowded))
    return await tx.$count(oauthClients) < MOST_CLIENTS
  }

  let registering = 0
  let lastRegistration: Promise<unknown> = Promise.resolve()
  /** Waits here and not in the database, where everyone who waits would hold a connection that the shop needs. */
  async function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
    if (registering >= MAX_REGISTERING) {
      throw new OAuthError('temporarily_unavailable', 'Too many apps are registering at the moment. Try again shortly', 503)
    }
    registering++
    const turn = lastRegistration.then(work)
    lastRegistration = turn.catch(() => {})
    return turn.finally(() => registering--)
  }

  return {
    resource,

    /** What the consent page shows. */
    async describe(input: unknown, person: StaffActor) {
      const { client, params } = await check(input)
      const asked = params.scope?.split(' ').filter(Boolean)
      const redirect = new URL(params.redirect_uri)
      return {
        client: { name: client.name, host: client.host },
        redirect: { address: params.redirect_uri, host: redirect.host, local: isLoopback(redirect) },
        scopes: offeredScopes(person.role).map((scope) => {
          const isPrivate = isPrivateScope(scope)
          return { scope, private: isPrivate, asked: !isPrivate && (!asked?.length || asked.includes(scope)) }
        }),
        denyUrl: answerUrl(params.redirect_uri, params.state, { error: 'access_denied' }),
      }
    },

    /** Called when a signed-in person agreed. Returns where to send the browser. */
    async authorize(input: unknown, scopes: string[], person: StaffActor): Promise<{ redirectTo: string }> {
      const { client, params } = await check(input)
      const allowed = offeredScopes(person.role)
      const extra = scopes.filter(scope => !allowed.includes(scope as Permission))
      if (extra.length) throw new OperationError('forbidden', `Your role does not allow: ${extra.join(', ')}`)
      const now = Date.now()
      const code = newToken('code')
      await db.insert(oauthCodes).values({
        codeHash: hashToken(code),
        staffId: person.staffId,
        clientId: client.id,
        clientName: client.name,
        redirectUri: params.redirect_uri,
        codeChallenge: params.code_challenge,
        resource,
        scopes: allowed.filter(scope => scopes.includes(scope)),
        expiresAt: new Date(now + CODE_LIFE),
      })
      return { redirectTo: answerUrl(params.redirect_uri, params.state, { code }) }
    },

    async token(form: URLSearchParams) {
      const asked = form.get('resource')
      if (asked !== null && !isOurResource(asked)) throw new OAuthError('invalid_target', `This server issues tokens only for ${resource}`)
      const grant = form.get('grant_type')
      if (grant !== 'authorization_code' && grant !== 'refresh_token') {
        throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token')
      }
      const result = await (grant === 'authorization_code' ? exchangeCode(form) : refresh(form))
      if (result instanceof OAuthError) throw result
      return result
    },

    /** RFC 7009: ends the whole connection. An unknown token is not an error, so nothing can be learned. */
    async revoke(form: URLSearchParams): Promise<void> {
      await db.transaction(async (tx) => {
        const [found] = await tx.select({ id: mcpConnections.id }).from(mcpTokens)
          .innerJoin(mcpConnections, eq(mcpConnections.id, mcpTokens.connectionId))
          .where(and(eq(mcpTokens.tokenHash, hashToken(form.get('token') ?? '')), eq(mcpConnections.kind, 'oauth')))
        if (!found) return
        const reason = 'the app signed out'
        if (await endConnection(tx, found.id, { now: new Date(), label: `system: ${reason}` })) {
          await writeAudit(tx, 'connections.revoke', { type: 'system', reason }, [{ target: `connection/${found.id}` }])
        }
      })
    },

    /** RFC 7591, for clients without a metadata document. Every client is public: none gets a secret. */
    async register(body: unknown, source: string | null = null) {
      const parsed = clientMetadata.safeParse(body)
      if (!parsed.success) throw new OAuthError('invalid_client_metadata', 'Send client_name and redirect_uris')
      const redirectUris = parsed.data.redirect_uris
      if (!redirectUris.every(isAllowedRedirect)) {
        throw new OAuthError('invalid_redirect_uri', 'redirect_uris must use https, or http on localhost, without a fragment')
      }
      const id = newToken('client')
      const name = parsed.data.client_name || 'Unnamed app'
      await inTurn(() => db.transaction(async (tx) => {
        // One at a time, also with a second process: two that make room at once would remove the same clients, and then both take the one free place.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hojreh oauth clients'))`)
        if (!await makeRoom(tx, Date.now())) {
          throw new OAuthError('temporarily_unavailable', 'Too many apps are registered. Use a personal token', 503)
        }
        await tx.insert(oauthClients).values({ id, name, redirectUris, source })
      }))
      return {
        client_id: id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: name,
        redirect_uris: redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }
    },

    /** RFC 9728 */
    resourceMetadata: () => ({
      resource,
      authorization_servers: [url],
      scopes_supported: offeredScopes(),
      bearer_methods_supported: ['header'],
      resource_name: 'Hojreh',
    }),

    /** RFC 8414 */
    serverMetadata: () => ({
      issuer: url,
      authorization_endpoint: `${url}/panel/connect`,
      token_endpoint: `${url}/oauth/token`,
      registration_endpoint: `${url}/oauth/register`,
      revocation_endpoint: `${url}/oauth/revoke`,
      scopes_supported: offeredScopes(),
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    }),

    /** Sent with every 401, which is what makes a client start signing in. */
    challenge: (error?: string) => [
      `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp"`,
      `scope="${defaultScopes().join(' ')}"`,
      ...(error ? [`error="${error}"`] : []),
    ].join(', '),
  }
}

export type OAuth = ReturnType<typeof createOAuth>
