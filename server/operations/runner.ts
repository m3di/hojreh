import { randomUUID } from 'node:crypto'
import { DrizzleQueryError } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database, Transaction } from '../db/client'
import { auditLog } from '../db/schema'
import { collectPrivate, noPrivateValues, redact } from '../security/redact'
import type { PrivateValues } from '../security/redact'
import { actorLabel, hasPermission, staffIdOf } from './actor'
import type { Actor } from './actor'
import type { AuditEntry, Operation, OperationContext } from './define'
import { OperationError } from './errors'
import { claimRequest, findAnswer, requestKey, storeAnswer } from './request-id'
import { requireStorableText } from './storable'
import { canRetry, isCommitUnknown, pauseBeforeRetry } from './transaction-outcome'

/** How often a transaction is tried when it collides with others. */
const MAX_ATTEMPTS = 5

export type RunOperation = <Input extends z.ZodType, Output>(
  operation: Operation<string, Input, Output>,
  input: unknown,
  actor: Actor,
  options?: RunOptions,
) => Promise<Output>

export interface RunOptions {
  /**
   * For a write that may be sent twice, because an answer can get lost: the same random id for every attempt. The change
   * is made once, and a repeat gets the first answer again, as JSON. Reads and nested runs ignore it. See `request-id.ts`.
   */
  requestId?: string
}

/** For an operation that runs inside another one. */
export interface Nested {
  /** The outer operation. Work for after the commit or a rollback waits for what happens to that one. */
  outer: OperationContext
  /** The agent that asked for it, when the actor is the person who approved. */
  askedBy?: string
  /** Sees what the operation changed, and undoes it by throwing. */
  check?(entries: AuditEntry[]): void
}

/** The only way to run an operation: permission, validation, transaction, handler, audit. */
export function createRunner(db: Database | Transaction, nested?: Nested): RunOperation {
  return async (operation, input, actor, options = {}) => {
    checkAccess(operation, actor)
    requireStorableText(input, operation.name)

    const parsed = operation.input.safeParse(input ?? {})
    if (!parsed.success) {
      throw new OperationError('invalid_input', `Invalid input for ${operation.name}`, { issues: publicIssues(parsed.error) })
    }

    const found = noPrivateValues()
    collectPrivate(operation.input, input, found)
    collectPrivate(operation.input, parsed.data, found)
    const now = new Date()
    const undoPrepare: Later = []

    const request = options.requestId !== undefined && operation.kind === 'write' && !nested
      ? requestKey(options.requestId, actor, operation.name, parsed.data)
      : null
    // Looked for before the slow work of `prepare`, and once more in the transaction, where nobody else can take the id.
    const answered = request && await findAnswer(db, request).catch(error => Promise.reject(toOperationError(error, operation.name)))
    if (answered) return answered.result as never

    let prepared: unknown
    try {
      prepared = await operation.prepare?.({ actor, now, afterRollback: work => void undoPrepare.push(work) }, parsed.data)
    }
    catch (error) {
      await runLater(undoPrepare, `${operation.name} after rollback`)
      throw toOperationError(error, operation.name)
    }

    for (let attempt = 1; ; attempt++) {
      // Every attempt starts clean. What `prepare` made is kept until the last one fails.
      const entries: AuditEntry[] = []
      const afterCommit: Later = []
      const undoRun: Later = []
      let finished = false
      let isRepeat = false
      try {
        const output = await db.transaction(async (tx) => {
          const earlier = request && await claimRequest(tx, request, now)
          if (earlier) {
            isRepeat = true
            return earlier.result as never
          }
          const result = await operation.run({
            db: tx,
            actor,
            now,
            audit: entry => void entries.push(entry),
            markSecret: value => void found.secrets.add(value),
            ...nested?.askedBy !== undefined && { askedBy: nested.askedBy },
            afterCommit: work => void afterCommit.push(work),
            afterRollback: work => void undoRun.push(work),
          }, parsed.data, prepared as never)

          if (operation.kind === 'write') {
            if (!entries.length && !operation.quiet) throw new Error(`${operation.name} changed something without calling ctx.audit()`)
            nested?.check?.(entries)
            const { needsApproval } = operation
            if (needsApproval && actor.type === 'mcp' && await needsApproval.check({ db: tx, actor, now, markSecret: value => void found.secrets.add(value) }, entries)) {
              throw new OperationError('approval_required', `${operation.name} must be approved by a person when ${needsApproval.when}`)
            }
            if (entries.length) await writeAudit(tx, operation.name, actor, entries, found)
          }
          if (request) await storeAnswer(tx, request, result, found)
          finished = true
          return result
        }, operation.kind === 'read'
          // One snapshot for all of its queries, so a list and its details always fit together.
          ? { accessMode: 'read only', isolationLevel: 'repeatable read' }
          : { accessMode: 'read write' })
        if (nested) {
          afterCommit.forEach(work => nested.outer.afterCommit(work))
          const undo = [...undoRun, ...undoPrepare]
          undo.forEach(work => nested.outer.afterRollback(work))
          return output
        }
        // The first attempt prepared its own.
        if (isRepeat) await runLater(undoPrepare, `${operation.name} after a repeat`)
        // The change is saved, so the caller must not be told that later work failed.
        await runLater(afterCommit, `${operation.name} after commit`)
        return output
      }
      catch (error) {
        // The change may be saved. Files that nothing refers to are better than a change without its files.
        if (!nested && finished && isCommitUnknown(error)) throw toOperationError(error, `${operation.name} at commit, outcome unknown`)
        await runLater(undoRun, `${operation.name} after rollback`)
        if (!nested && canRetry(error) && attempt < MAX_ATTEMPTS) {
          await pauseBeforeRetry(attempt)
          continue
        }
        await runLater(undoPrepare, `${operation.name} after rollback`)
        // The outer operation holds locks too, so only the whole of it can be tried again.
        if (nested && canRetry(error)) throw error
        throw toOperationError(error, operation.name)
      }
    }
  }
}

type Later = (() => unknown)[]

/** Runs every piece of work, logging failures instead of throwing them. */
async function runLater(list: Later, where: string) {
  for (const work of list) {
    try {
      await work()
    }
    catch (error) {
      toOperationError(error, where)
    }
  }
}

function checkAccess({ name, risk, permission }: Pick<Operation, 'name' | 'risk' | 'permission'>, actor: Actor) {
  if (actor.type === 'mcp') {
    if (risk === 'never') throw new OperationError('not_available', `${name} is not available through MCP`)
    if (risk === 'approval') throw new OperationError('approval_required', `${name} must be approved by a person in the panel`)
  }
  if (hasPermission(actor, permission)) return
  if (actor.type === 'visitor') throw new OperationError('unauthenticated', 'Sign in first')
  throw new OperationError('forbidden', `${name} needs the ${permission} permission`, { permission })
}

export interface PublicIssue {
  path: string
  code: string
  message: string
  /** From `.refine(…, { params: { reason } })`: has a text in the panel, `errors.reason.<reason>`. */
  reason?: string
}

/** Zod's issues in a short, stable form. Rejected values are left out, since one could be a secret. */
export function publicIssues(error: z.core.$ZodError): PublicIssue[] {
  return error.issues.map((issue) => {
    const { path, code, message } = issue
    const reason = code === 'custom' ? issue.params?.reason : undefined
    return { path: path.join('.'), code: code ?? 'custom', message, ...typeof reason === 'string' ? { reason } : {} }
  })
}

export async function writeAudit(
  tx: Database | Transaction,
  operation: string,
  actor: Actor,
  entries: AuditEntry[],
  found: PrivateValues = noPrivateValues(),
) {
  await tx.insert(auditLog).values(entries.map(entry => ({
    operation,
    target: String(redact(entry.target, found)),
    actorType: actor.type,
    staffId: staffIdOf(actor),
    connectionId: actor.type === 'mcp' ? actor.connectionId : null,
    actorLabel: actorLabel(actor),
    before: redact(entry.before, found),
    after: redact(entry.after, found, entry.before),
  })))
}

/**
 * Turns an unexpected failure into `internal` with an incident id that is also in the server log.
 * Database errors carry query parameters and row values, so only their safe parts are logged.
 */
export function toOperationError(error: unknown, where: string): OperationError {
  if (error instanceof OperationError) return error
  const incident = randomUUID()
  console.error(`[${where}] incident ${incident}: ${describeError(error)}`)
  return new OperationError('internal', 'Something went wrong on the server', { incident })
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'non-error thrown'
  const database = findDatabaseError(error)
  if (!database) return error.stack ?? error.message
  const { code, constraint, table, column } = database as Error & Record<string, unknown>
  // Class 42 is a mistake in our SQL; its message names tables and columns, not values.
  const message = String(code).startsWith('42') ? database.message : undefined
  const frames = error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 8).join('\n') ?? ''
  return `database error ${JSON.stringify({ code, message, constraint, table, column })}\n${frames}`
}

function findDatabaseError(error: Error): Error | null {
  if ('code' in error && 'severity' in error) return error
  // Drizzle puts the query parameters in its message, so only the cause may be described.
  if (error instanceof DrizzleQueryError) return error.cause ?? new Error('query failed')
  return error.cause instanceof Error ? findDatabaseError(error.cause) : null
}
