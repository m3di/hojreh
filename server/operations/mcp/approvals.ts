import { createHash } from 'node:crypto'
import { and, desc, eq, gt, inArray, lt, lte, ne, or } from 'drizzle-orm'
import { z } from 'zod'
import { connectionActor, stillActive } from '../../auth/connections'
import type { Transaction } from '../../db/client'
import { approvals, mcpConnections, staff } from '../../db/schema'
import { getSecretBox } from '../../runtime'
import { newReference } from '../../security/tokens'
import { actorLabel, hasPermission, staffIdOf } from '../actor'
import type { AnyOperation, AuditEntry, OperationContext, ReviewContext, ReviewFacts } from '../define'
import { canNeedApproval, defineOperation } from '../define'
import { OperationError } from '../errors'
import { activeRegistry } from '../registry'
import { createRunner, publicIssues } from '../runner'
import type { PrivateValues } from '../../security/redact'
import { collectPrivate, noPrivateValues, personalTexts, redact } from '../../security/redact'
import { toolName, withToolNames } from '../../mcp/names'

const EXPIRES_AFTER = 7 * 24 * 60 * 60 * 1000
const MAX_PENDING = 20

type Row = typeof approvals.$inferSelect

/** What is stored encrypted: the input can hold secrets, and a plain hash of a phone number can be guessed. */
interface SealedRequest { input: unknown, fingerprint: string }

const sealName = (id: string) => `approval/${id}`

/** The same text for the same value, whatever the order of its keys. Fields named in `without` are left out. */
function canonical(value: unknown, without: readonly string[] = []): string {
  const visit = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(visit)
    if (typeof item !== 'object' || item === null) return item
    return Object.fromEntries(Object.entries(item).filter(([key]) => !without.includes(key))
      .sort(([a], [b]) => a < b ? -1 : 1).map(([key, inner]) => [key, visit(inner)]))
  }
  return JSON.stringify(visit(JSON.parse(JSON.stringify(value ?? null))))
}

/** Equal only when an operation would change the same things, from the same values, to the same values. */
const fingerprint = (operation: AnyOperation, entries: AuditEntry[]) =>
  createHash('sha256').update(canonical(entries.map(({ target, before = null, after = null, newTarget }) => ({ target: newTarget ?? target, before, after })), operation.volatile)).digest('hex')

const statusOf = (row: Row, now: Date) => row.status === 'pending' && row.expiresAt <= now ? 'expired' : row.status

function findOperation(name: string): AnyOperation {
  const operation = activeRegistry().get(name)
  if (!operation) throw new OperationError('not_found', `There is no operation ${name}`)
  return operation
}

function parseInput(operation: AnyOperation, input: unknown) {
  const parsed = operation.input.safeParse(input ?? {})
  if (!parsed.success) {
    throw new OperationError('invalid_input', `Invalid input for ${operation.name}`, { issues: publicIssues(parsed.error) })
  }
  const found = noPrivateValues()
  collectPrivate(operation.input, input, found)
  collectPrivate(operation.input, parsed.data, found)
  return { data: parsed.data, found }
}

const reviewContext = (ctx: OperationContext, db: Transaction, found: PrivateValues): ReviewContext => ({
  db,
  actor: ctx.actor,
  now: ctx.now,
  markSecret: value => void found.secrets.add(value),
})

class RolledBack extends Error {}

/** What the operation says it would do. One without a `review` is tried out, so the caller has to undo what this did. */
async function reviewOrTry(context: ReviewContext, operation: AnyOperation, data: unknown): Promise<AuditEntry[]> {
  if (operation.review) return operation.review(context, data)
  const entries: AuditEntry[] = []
  await operation.run({ ...context, audit: entry => void entries.push(entry), afterCommit() {}, afterRollback() {} }, data, undefined)
  return entries
}

/** What the operation would change if it ran now. Whatever `review` itself does to the database is undone. */
async function reviewWithoutTrace(ctx: OperationContext, operation: AnyOperation, input: unknown) {
  const { data, found } = parseInput(operation, input)
  let entries: AuditEntry[] = []
  await ctx.db.transaction(async (tx) => {
    entries = await reviewOrTry(reviewContext(ctx, tx, found), operation, data)
    throw new RolledBack()
  }).catch((error) => {
    if (!(error instanceof RolledBack)) throw error
  })
  const shown = (values: PrivateValues) => entries.map(({ target, before, after, newTarget }) => ({
    target: newTarget ?? String(redact(target, values)),
    before: redact(before, values) ?? null,
    // The reference it had in the trial is not the one it will get.
    after: redact(newTarget ? { ...after as object, ref: undefined } : after, values, before) ?? null,
  }))
  const recorded = shown(found)
  // Secrets are also removed by value, so an agent could name an amount as its secret to hide the amount.
  if (JSON.stringify(recorded) !== JSON.stringify(shown({ ...found, secrets: new Set() }))) {
    throw new OperationError('invalid_input', 'A secret has the same text as something that has to be shown to whoever approves')
  }
  return { data, entries, recorded }
}

/**
 * Records what an agent wants to do. The MCP endpoint runs this when a tool needs approval; it is not in the
 * registry, so nobody can call it by name. The operation itself does not run, only its `review`: a request that
 * could not succeed is refused now, and the person sees what would change.
 */
export const requestApproval = defineOperation({
  name: 'approvals.request',
  description: 'Asks a person to approve an operation.',
  kind: 'write',
  input: z.strictObject({ operation: z.string(), input: z.unknown() }),
  permission: 'mcp.connect',
  risk: 'direct',
  async run(ctx, { operation: name, input }) {
    const { actor, now } = ctx
    if (actor.type !== 'mcp') throw new OperationError('forbidden', 'Only an agent asks for approval')
    const operation = findOperation(name)
    if (!canNeedApproval(operation) || operation.kind !== 'write') throw new Error(`${name} does not need approval`)
    if (!hasPermission(actor, operation.permission)) {
      throw new OperationError('forbidden', `This connection may not use ${name}`, { permission: operation.permission })
    }
    const { data, entries, recorded } = await reviewWithoutTrace(ctx, operation, input)
    const request: SealedRequest = { input, fingerprint: fingerprint(operation, entries) }

    const mine = await ctx.db.select().from(approvals).where(and(
      eq(approvals.connectionId, actor.connectionId), eq(approvals.status, 'pending'), gt(approvals.expiresAt, now)))
    // Asking twice for the same thing gives one request, not two to approve.
    const same = mine.find((row) => {
      const other = row.operation === name ? openRequest(row) : null
      if (other?.fingerprint !== request.fingerprint) return false
      const parsed = operation.input.safeParse(other.input ?? {})
      return parsed.success && canonical(parsed.data) === canonical(data)
    })
    if (!same && mine.length >= MAX_PENDING) {
      throw new OperationError('conflict', `${MAX_PENDING} requests are already waiting. Ask a person to decide on them in the panel first`)
    }

    const reference = same?.id ?? newReference('A')
    const expiresAt = same?.expiresAt ?? new Date(now.getTime() + EXPIRES_AFTER)
    if (!same) {
      await ctx.db.insert(approvals).values({
        id: reference,
        operation: name,
        request: getSecretBox().seal(sealName(reference), JSON.stringify(request)),
        changes: recorded,
        connectionId: actor.connectionId,
        staffId: actor.staffId,
        requestedBy: actorLabel(actor),
        createdAt: now,
        expiresAt,
      })
    }
    ctx.audit({ target: `approval/${reference}`, after: { operation: name, targets: recorded.map(entry => entry.target) } })
    return { reference, status: 'pending' as const, expiresAt }
  },
})

/** Null when it cannot be read any more, because HOJREH_SECRET_KEY has changed since. */
function openRequest(row: Row): SealedRequest | null {
  try {
    return JSON.parse(getSecretBox().open(sealName(row.id), row.request)) as SealedRequest
  }
  catch {
    return null
  }
}

/**
 * An agent sees its own requests. A person sees their agents' requests and those they could decide on. The
 * filter runs in the database for agents, and by permission here because operations are not in the database.
 */
function mayDecide(ctx: OperationContext, row: Pick<Row, 'operation'>): boolean {
  const operation = activeRegistry().get(row.operation)
  return ctx.actor.type === 'staff' && !!operation && hasPermission(ctx.actor, operation.permission)
}

function visibleTo(ctx: OperationContext) {
  if (ctx.actor.type === 'mcp') return eq(approvals.connectionId, ctx.actor.connectionId)
  const decidable = activeRegistry().all().filter(item => canNeedApproval(item) && hasPermission(ctx.actor, item.permission))
  return or(eq(approvals.staffId, staffIdOf(ctx.actor)!), inArray(approvals.operation, decidable.map(item => item.name)))
}

function present(ctx: OperationContext, row: Row) {
  const description = activeRegistry().get(row.operation)?.description ?? row.operation
  const forAgent = ctx.actor.type === 'mcp'
  return {
    reference: row.id,
    operation: forAgent ? toolName(row.operation) : row.operation,
    description: forAgent ? withToolNames(description) : description,
    status: statusOf(row, ctx.now),
    targets: row.changes.map(change => change.target),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    decidedAt: row.decidedAt,
    error: row.error,
  }
}

export const listApprovals = defineOperation({
  name: 'approvals.list',
  description: 'Requests that wait for a person, or were decided. Newest first.',
  kind: 'read',
  input: z.strictObject({
    status: z.enum(['waiting', 'decided']).optional().describe('waiting: a person can still decide. decided: everything else'),
    before: z.string().max(20).optional().describe('Continue after the last reference of the previous page'),
    limit: z.int().min(1).max(50).default(10),
  }),
  permission: 'mcp.connect',
  risk: 'direct',
  async run(ctx, { status, before, limit }) {
    const wanted = {
      waiting: and(eq(approvals.status, 'pending'), gt(approvals.expiresAt, ctx.now)),
      decided: or(ne(approvals.status, 'pending'), lte(approvals.expiresAt, ctx.now)),
    }
    const [last] = before
      ? await ctx.db.select().from(approvals).where(and(eq(approvals.id, before), visibleTo(ctx)))
      : []
    if (before && !last) throw new OperationError('not_found', `There is no request ${before}`)
    const rows = await ctx.db.select().from(approvals).where(and(
      visibleTo(ctx),
      status && wanted[status],
      last && or(lt(approvals.createdAt, last.createdAt), and(eq(approvals.createdAt, last.createdAt), lt(approvals.id, last.id))),
    )).orderBy(desc(approvals.createdAt), desc(approvals.id)).limit(limit)
    return rows.map(row => present(ctx, row))
  },
})

/** The operation's own words about a waiting request. Without them the changes still say everything. */
async function readFacts(ctx: OperationContext, row: Row, from: number, limit: number): Promise<Required<ReviewFacts>> {
  const nothing = { summary: [], titles: {}, notes: [] }
  const operation = activeRegistry().get(row.operation)
  const request = openRequest(row)
  if (statusOf(row, ctx.now) !== 'pending' || !operation?.facts || !request) return nothing
  try {
    const { data, found } = parseInput(operation, request.input)
    const facts = await operation.facts(reviewContext(ctx, ctx.db, found), data, row.changes)
    // The operation chose these names and values for the person who decides, so no field name hides them.
    const { summary = [], titles = {}, notes = [] } = redact(facts, { ...found, personalNames: new Set() }) as ReviewFacts
    const shown = JSON.stringify(row.changes.slice(from, from + limit))
    return { summary, notes, titles: Object.fromEntries(Object.entries(titles).filter(([reference]) => shown.includes(`"${reference}"`))) }
  }
  catch (error) {
    if (error instanceof OperationError) return nothing
    throw error
  }
}

/**
 * What the agent wrote in fields for personal data, which the changes leave out. `text` is null for a person who may not
 * see customers. Empty when the request can no longer be read, and then it cannot be approved either.
 */
function agentTexts(ctx: OperationContext, row: Row): { field: string, text: string | null }[] {
  const operation = activeRegistry().get(row.operation)
  const request = operation && openRequest(row)
  if (!request || !operation.input.safeParse(request.input ?? {}).success) return []
  const mayRead = hasPermission(ctx.actor, 'customers.read')
  const { found } = parseInput(operation, request.input)
  return personalTexts(operation.input, request.input)
    .map(({ field, text }) => ({ field, text: mayRead ? String(redact(text, found)) : null }))
}

export const getApproval = defineOperation({
  name: 'approvals.get',
  description: 'One request: whether it is pending, approved, rejected, stale, failed or expired, and why it failed.',
  kind: 'read',
  input: z.strictObject({
    reference: z.string().max(20).describe('Such as A-7KQ2MDXR'),
    from: z.int().min(0).default(0).describe('For the panel: the first change to show'),
    limit: z.int().min(1).max(100).default(50).describe('For the panel: how many changes to show'),
  }),
  permission: 'mcp.connect',
  risk: 'direct',
  async run(ctx, { reference, from, limit }) {
    const [row] = await ctx.db.select().from(approvals).where(and(eq(approvals.id, reference), visibleTo(ctx)))
    if (!row) throw new OperationError('not_found', `There is no request ${reference}`)
    const summary = present(ctx, row)
    // An agent asked for these changes, so it needs only the outcome. Names of staff are not for it either.
    if (ctx.actor.type === 'mcp') return summary
    return {
      ...summary,
      changes: row.changes.slice(from, from + limit),
      changeCount: row.changes.length,
      ...await readFacts(ctx, row, from, limit),
      writtenByAgent: agentTexts(ctx, row),
      requestedBy: row.requestedBy,
      decidedBy: row.decidedBy,
      mayDecide: summary.status === 'pending' && mayDecide(ctx, row),
    }
  },
})

/** Whether who asked could still ask for this: enabled, connected, and with the role and scope for it. */
async function mayStillAsk(ctx: OperationContext, row: Row, operation: AnyOperation): Promise<boolean> {
  const [found] = await ctx.db.select({ connection: mcpConnections, staffName: staff.name, role: staff.role }).from(mcpConnections)
    .innerJoin(staff, eq(staff.id, mcpConnections.staffId))
    .where(and(eq(mcpConnections.id, row.connectionId), ...stillActive(ctx.now)))
  return !!found && hasPermission(connectionActor(found), operation.permission)
}

/** Locks the request, so that of two people deciding at once the second finds it decided. */
async function takePending(ctx: OperationContext, reference: string): Promise<Row> {
  if (ctx.actor.type !== 'staff') throw new OperationError('forbidden', 'Only a signed-in person can decide')
  const [row] = await ctx.db.select().from(approvals).where(and(eq(approvals.id, reference), visibleTo(ctx))).for('update')
  if (!row) throw new OperationError('not_found', `There is no request ${reference}`)
  const status = statusOf(row, ctx.now)
  if (status !== 'pending') throw new OperationError('conflict', `Request ${reference} is ${status}`, { status })
  if (!mayDecide(ctx, row)) throw new OperationError('forbidden', `Your role does not allow ${row.operation}`)
  return row
}

const decideInput = z.strictObject({ reference: z.string().max(20) })

export const approve = defineOperation({
  name: 'approvals.approve',
  description: 'Runs what an agent asked for, once, if nothing changed since. Otherwise the request becomes stale.',
  kind: 'write',
  input: decideInput,
  permission: 'mcp.connect',
  risk: 'never',
  async run(ctx, { reference }) {
    const row = await takePending(ctx, reference)
    let status: 'approved' | 'stale' | 'failed' = 'approved'
    let error: Row['error'] = null
    let differs = false
    const known = noPrivateValues()
    try {
      const operation = findOperation(row.operation)
      const request = openRequest(row)
      if (!request) throw new OperationError('not_available', 'This request can no longer be read. Ask the agent to make a new one')
      if (!await mayStillAsk(ctx, row, operation)) {
        throw new OperationError('not_available', 'The person or agent who asked for this no longer has access to it')
      }
      // Not undone here, so that its locks last until the operation has run.
      const { data, found } = parseInput(operation, request.input)
      found.secrets.forEach(secret => known.secrets.add(secret))
      const isStale = () => new OperationError('conflict', 'What this request would change is different now. Ask the agent to look again and make a new request')
      const entries = await operation.review?.(reviewContext(ctx, ctx.db, found), data)
      if (entries && fingerprint(operation, entries) !== request.fingerprint) throw isStale()
      await createRunner(ctx.db, {
        outer: ctx,
        askedBy: row.requestedBy,
        check(done) {
          if (fingerprint(operation, done) === request.fingerprint) return
          // Without a review the run itself is the comparison, and it is undone.
          if (!entries) throw isStale()
          differs = true
          throw new OperationError('internal', 'This would have done something else than it showed, so it was undone. Please report it to the Hojreh project')
        },
      })(operation, request.input, ctx.actor)
    }
    catch (caught) {
      // A refusal is an outcome to record. Anything unexpected undoes everything and leaves the request waiting.
      if (!(caught instanceof OperationError) || caught.code === 'forbidden' || (caught.code === 'internal' && !differs)) throw caught
      if (differs) console.error(`[approvals.approve] ${row.operation} audited something else than its review showed`)
      status = caught.code === 'conflict' ? 'stale' : 'failed'
      error = { code: caught.code, message: String(redact(caught.message, known)) }
    }
    await ctx.db.update(approvals).set({ status, error, decidedAt: ctx.now, decidedBy: actorLabel(ctx.actor) })
      .where(eq(approvals.id, reference))
    ctx.audit({ target: `approval/${reference}`, before: { status: 'pending' }, after: { status, operation: row.operation, requestedBy: row.requestedBy } })
    return { reference, status, error }
  },
})

export const reject = defineOperation({
  name: 'approvals.reject',
  description: 'Refuses what an agent asked for. Nothing changes.',
  kind: 'write',
  input: decideInput,
  permission: 'mcp.connect',
  risk: 'never',
  async run(ctx, { reference }) {
    const row = await takePending(ctx, reference)
    await ctx.db.update(approvals).set({ status: 'rejected', decidedAt: ctx.now, decidedBy: actorLabel(ctx.actor) })
      .where(eq(approvals.id, reference))
    ctx.audit({ target: `approval/${reference}`, before: { status: 'pending' }, after: { status: 'rejected', operation: row.operation, requestedBy: row.requestedBy } })
    return { reference, status: 'rejected' as const }
  },
})
