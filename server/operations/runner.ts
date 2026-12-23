import { randomUUID } from 'node:crypto'
import { DrizzleQueryError } from 'drizzle-orm'
import type { z } from 'zod'
import type { Database, Transaction } from '../db/client'
import { auditLog } from '../db/schema'
import { collectPrivate, leaves, noPrivateValues, redact } from '../security/redact'
import type { PrivateValues } from '../security/redact'
import { actorLabel, hasPermission, staffIdOf } from './actor'
import type { Actor } from './actor'
import type { AuditEntry, Operation, OperationContext } from './define'
import { OperationError } from './errors'

export type RunOperation = <Input extends z.ZodType, Output>(
  operation: Operation<string, Input, Output>,
  input: unknown,
  actor: Actor,
) => Promise<Output>

/** For an operation that runs inside another one. */
export interface Nested {
  /** The outer operation. Work for after the commit or a rollback waits for what happens to that one. */
  outer: OperationContext
  /** Sees what the operation changed, and undoes it by throwing. */
  check?(entries: AuditEntry[]): void
}

/** The only way to run an operation: permission, validation, transaction, handler, audit. */
export function createRunner(db: Database | Transaction, nested?: Nested): RunOperation {
  return async (operation, input, actor) => {
    checkAccess(operation, actor)

    const parsed = operation.input.safeParse(input ?? {})
    if (!parsed.success) {
      throw new OperationError('invalid_input', `Invalid input for ${operation.name}`, { issues: publicIssues(parsed.error) })
    }

    const found = noPrivateValues()
    collectPrivate(operation.input, input, found)
    collectPrivate(operation.input, parsed.data, found)
    const entries: AuditEntry[] = []
    const afterCommit: (() => unknown)[] = []
    let output
    try {
      output = await db.transaction(async (tx) => {
        const result = await operation.run({
          db: tx,
          actor,
          now: new Date(),
          audit: entry => void entries.push(entry),
          markSecret: value => void found.secrets.add(value),
          markPersonal: value => leaves(value).forEach(leaf => found.personal.add(leaf)),
          afterCommit: work => void afterCommit.push(work),
        }, parsed.data)

        if (operation.kind === 'write') {
          if (!entries.length) throw new Error(`${operation.name} changed something without calling ctx.audit()`)
          nested?.check?.(entries)
          await writeAudit(tx, operation.name, actor, entries, found)
        }
        return result
      }, { accessMode: operation.kind === 'read' ? 'read only' : 'read write' })
    }
    catch (error) {
      throw toOperationError(error, operation.name)
    }

    if (nested) {
      afterCommit.forEach(work => nested.outer.afterCommit(work))
      return output
    }
    for (const work of afterCommit) {
      try {
        await work()
      }
      catch (error) {
        // The change is saved, so the caller must not be told that it failed.
        toOperationError(error, `${operation.name} after commit`)
      }
    }
    return output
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
}

/** Zod's issues in a short, stable form. Rejected values are left out, since one could be a secret. */
export function publicIssues(error: z.core.$ZodError): PublicIssue[] {
  return error.issues.map(({ path, code, message }) => ({ path: path.join('.'), code: code ?? 'custom', message }))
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
