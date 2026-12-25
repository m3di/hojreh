import { createMcpHandler, ProtocolError, ProtocolErrorCode, Server } from '@modelcontextprotocol/server'
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { isLanguage, LANGUAGE_CODES } from '../../shared/languages'
import { readConnection } from '../auth/connections'
import type { McpActor } from '../auth/connections'
import type { OAuth } from '../auth/oauth'
import type { Database } from '../db/client'
import { VISITOR } from '../operations/actor'
import type { AnyOperation } from '../operations/define'
import { OperationError } from '../operations/errors'
import { requestApproval } from '../operations/mcp/approvals'
import { activeRegistry } from '../operations/registry'
import { publicIssues, toOperationError } from '../operations/runner'
import type { RunOperation } from '../operations/runner'
import { getShop } from '../operations/storefront'
import { createRateLimiter } from '../security/rate-limit'
import { compactSchema, lightAnswer } from './compact'
import { frictionInput, reportFriction } from './friction'
import { instructions, setupPrompt } from './instructions'
import { nameToolsIn, toolName, withToolNames } from './names'

const MINUTE = 60 * 1000
const MAX_BODY = 1024 * 1024
const FRICTION = 'report_friction'
const SETUP = 'setup_shop'

const inputSchema = (schema: z.ZodType) =>
  compactSchema(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })) as Tool['inputSchema']

/** Operations never change while the server runs, and making a schema is slow. */
const described = new WeakMap<AnyOperation, Tool>()

export function describeTool(operation: AnyOperation): Tool {
  const known = described.get(operation)
  if (known) return known
  const reads = operation.kind === 'read'
  const tool: Tool = {
    name: toolName(operation.name),
    description: withToolNames(operation.description)
      + (operation.risk === 'approval' ? ' Needs approval: this returns a reference, and a person decides in the panel.' : '')
      + (operation.needsApproval ? ` Needs approval when ${operation.needsApproval.when}: then nothing changes yet, and this returns a reference.` : ''),
    inputSchema: nameToolsIn(inputSchema(operation.input)),
    annotations: {
      readOnlyHint: reads,
      destructiveHint: !reads && (operation.destructive ?? true),
      openWorldHint: false,
    },
  }
  described.set(operation, tool)
  return tool
}

const FRICTION_TOOL: Tool = {
  name: FRICTION,
  description: 'Prepares a report for the Hojreh project when a tool is missing, confusing or broken: a search for similar issues, then a title and text. Posts nothing.',
  inputSchema: inputSchema(frictionInput),
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}

const answer = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value ?? null) }] })

const HINTS: Partial<Record<OperationError['code'], string>> = {
  invalid_input: 'Each issue names a field and what it accepts. The tool\'s input schema lists the fields; for settings of the theme and of sections, theme_describe does.',
  conflict: 'Something changed since you read it. Read it again, then repeat the change if it still makes sense.',
  forbidden: 'This connection or its person may not do this. More access needs a new sign-in with more scopes, or another role.',
  not_available: 'This is possible only for a person in the panel. Do not look for a way around it.',
  rate_limited: 'Wait for details.retryAfterSeconds, then send the same call again. Calls before that are refused too.',
  internal: `This is a fault in Hojreh, not in your input. If it happens again, prepare a report with ${FRICTION} and give this code.`,
}

function failure(error: OperationError): CallToolResult {
  const hint = HINTS[error.code]
  return { ...answer({ error: { ...nameToolsIn(error.toJSON()), ...(hint && { hint }) } }), isError: true }
}

export interface McpServices {
  db: Database
  run: RunOperation
  oauth: OAuth
  url: string
  version: string
  /** Calls each connection may make in a minute. */
  callsPerMinute?: number
}

/** The MCP endpoint as a web-standard handler. It keeps no session, so a restart does not disturb clients. */
export function createMcpEndpoint({ db, run, oauth, url, version, callsPerMinute = 120 }: McpServices) {
  const calls = createRateLimiter({ limit: callsPerMinute, windowMs: MINUTE })
  // Listing and connecting are cheap, but must not be endless either.
  const requests = createRateLimiter({ limit: callsPerMinute * 3, windowMs: MINUTE })

  async function call(actor: McpActor, name: string, input: unknown): Promise<unknown> {
    const wait = calls.hit(actor.connectionId)
    if (wait) throw new OperationError('rate_limited', `Too many calls: a connection may make ${callsPerMinute} in a minute. Wait ${wait} seconds, then go on`, { retryAfterSeconds: wait })
    if (name === FRICTION) {
      const parsed = frictionInput.safeParse(input)
      if (!parsed.success) throw new OperationError('invalid_input', 'Invalid input', { issues: publicIssues(parsed.error) })
      const { settings } = await run(getShop, {}, VISITOR)
      return reportFriction(parsed.data, {
        version,
        url,
        names: [actor.name, ...Object.values(settings.name)],
        operations: activeRegistry().all().map(item => item.name),
      })
    }
    const operation = activeRegistry().all().find(item => item.permission !== 'public' && toolName(item.name) === name)
    if (!operation) throw new OperationError('not_found', `There is no tool ${name}. List the tools to see what exists`)
    if (operation.risk !== 'approval') {
      try {
        return lightAnswer(operation.name, await run(operation, input, actor))
      }
      catch (error) {
        if (!operation.needsApproval || !(error instanceof OperationError) || error.code !== 'approval_required') throw error
      }
    }
    const request = await run(requestApproval, { operation: operation.name, input }, actor)
    return {
      ...request,
      message: `Nothing has changed yet. A person has to approve ${request.reference} at ${url}/panel/approvals. Tell your user, then check with approvals_get.`,
    }
  }

  function createServer(actor: McpActor): Server {
    const operations = activeRegistry().forMcp(actor)
    const server = new Server({ name: 'hojreh', title: 'Hojreh', version }, {
      capabilities: { tools: {}, prompts: {} },
      instructions: instructions(url),
    })
    server.setRequestHandler('tools/list', async () => ({ tools: [...operations.map(describeTool), FRICTION_TOOL] }))
    server.setRequestHandler('tools/call', async ({ params }) => {
      try {
        return answer(await call(actor, params.name, params.arguments ?? {}))
      }
      catch (error) {
        return failure(toOperationError(error, `mcp ${params.name.slice(0, 80)}`))
      }
    })
    server.setRequestHandler('prompts/list', async () => ({
      prompts: [{
        name: SETUP,
        title: 'Set up my shop',
        description: 'Takes a new shop step by step to one you can show: name, look, homepage, preview and publishing.',
        arguments: [{ name: 'language', description: `The language to talk in: ${LANGUAGE_CODES.join(' or ')}`, required: false }],
      }],
    }))
    server.setRequestHandler('prompts/get', async ({ params }) => {
      if (params.name !== SETUP) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no prompt ${params.name.slice(0, 80)}`)
      const language = params.arguments?.language
      if (language && !isLanguage(language)) {
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, `language must be ${LANGUAGE_CODES.join(' or ')}`)
      }
      const text = setupPrompt(new Set(operations.map(item => toolName(item.name))), url, language)
      return { messages: [{ role: 'user', content: { type: 'text', text } }] }
    })
    return server
  }

  const handler = createMcpHandler(({ authInfo }) => createServer(authInfo!.extra!.actor as McpActor), {
    maxRequestBodySize: MAX_BODY,
    // An open stream would outlive a revoked connection, and there are no change notices to send.
    maxSubscriptions: 0,
    // Without the message, which can quote what a client sent.
    onerror: error => console.warn(`[mcp] a request failed: ${error.name}${error.stack?.match(/\n\s+at .*/)?.[0] ?? ''}`),
  })

  const refuse = (status: number, message: string, headers: Record<string, string> = {}, data?: object) =>
    Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message, ...data && { data } } }, { status, headers: { 'cache-control': 'no-store', ...headers } })

  return async function serve(request: Request): Promise<Response> {
    // Agents are programs and send no Origin. A page on another site must not use the endpoint (DNS rebinding).
    const origin = request.headers.get('origin')
    if (origin && origin !== url) return refuse(403, 'Requests from web pages are not accepted')

    const token = /^Bearer ([\w.~+/=-]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
    const actor = token ? await readConnection(db, token, oauth.resource) : null
    if (!token || !actor) {
      const challenge = oauth.challenge(token ? 'invalid_token' : undefined)
      return refuse(401, token ? 'The access has expired or was ended. Sign in again' : 'Sign in first', { 'www-authenticate': challenge })
    }
    const wait = requests.hit(actor.connectionId)
    if (wait) return refuse(429, `Too many requests. Wait ${wait} seconds, then go on`, { 'retry-after': String(wait) }, { retryAfterSeconds: wait })

    const response = await handler.fetch(request, {
      authInfo: { token, clientId: actor.connectionId, scopes: [...actor.scopes], extra: { actor } },
    })
    response.headers.set('cache-control', 'no-store')
    return response
  }
}
