import type { z } from 'zod'
import type { Transaction } from '../db/client'
import type { Language } from '../../shared/languages'
import type { Permission } from '../../shared/permissions'
import type { Translated } from '../../shared/translated'
import type { Actor } from './actor'

/** What an MCP connection may do: run it, only ask for approval, or not see it at all. */
export type Risk = 'direct' | 'approval' | 'never'

export interface AuditEntry {
  /** Short stable reference to the thing that changed, such as `theme/draft` or `P-142`. */
  target: string
  before?: unknown
  after?: unknown
  /** For a target that this change makes, and that has no reference before: what a request for approval calls it. */
  newTarget?: string
}

export interface OperationContext {
  /** The operation's transaction. Reads get a read-only one. */
  db: Transaction
  actor: Actor
  now: Date
  /**
   * Every write calls this once per thing it changed. Secrets and personal fields of the input are removed before storing;
   * wrap other personal data in `personal()`. The target stays as it is, so never put any in it.
   */
  audit(entry: AuditEntry): void
  /** Marks a value the input schema could not mark with `secretField()`, so it never reaches the audit log. */
  markSecret(value: string): void
  /**
   * For an operation that a person approved: the label of the agent that asked for it and wrote its input, such as its
   * note. `actor` is the person.
   */
  askedBy?: string
  /**
   * Runs `work` after the transaction has committed, and never if it rolls back: for calls to other
   * services, deleting files, and anything slow. The caller's result waits for it, but its failure is only
   * logged. `ctx.db` is closed by then, so use `getDb()` or another operation.
   *
   * Not durable: if the server stops right after the commit, the work is lost. A payment or a message
   * also needs a stored state or a job in this transaction, from which it can be continued.
   */
  afterCommit(work: () => unknown): void
  /**
   * Runs `work` if the operation fails, once the transaction is rolled back: for removing files that were
   * stored on the way. Its own failure is only logged, and like `afterCommit` it does not survive a crash. It
   * does not run when the connection is lost during COMMIT, because the change may then be saved.
   *
   * After a deadlock `run` is called again, so it must not change anything outside the database without this.
   */
  afterRollback(work: () => unknown): void
}

export type ReviewContext = Pick<OperationContext, 'db' | 'actor' | 'now' | 'markSecret'>
export type PrepareContext = Pick<OperationContext, 'actor' | 'now' | 'afterRollback'>

export interface ReviewFacts {
  /** The request in a few numbers. `name` has a text in the panel: `panel.approvals.fact.<name>`. */
  summary?: { name: string, value: string | number, kind?: 'money' | 'percent' }[]
  /** What references are called, to show beside them. */
  titles?: Record<string, Translated>
  /** What to know or do before deciding. Each has a text in the panel: `panel.approvals.note.<name>`. */
  notes?: string[]
  /** Variants that become something else, and what each then costs. */
  variants?: { ref: string, price: number, texts: { language: Language, was: string, becomes: string }[] }[]
}

export interface Operation<
  Name extends string = string, Input extends z.ZodType = z.ZodType, Output = unknown, Prepared = unknown,
> {
  /** `area.verb`, lowercase, stable once released. */
  name: Name
  /** One or two sentences for people and agents. */
  description: string
  kind: 'read' | 'write'
  input: Input
  permission: Permission | 'public'
  risk: Risk
  /** Hint for agents. Set to false on a write that loses nothing, such as adding a row or editing a draft. */
  destructive?: boolean
  /**
   * For a write that may end without `ctx.audit()`: a visitor's basket is not a change of the shop, and a repeated
   * payment callback changes nothing. Never for something that staff or agents do.
   */
  quiet?: boolean
  /**
   * For a `direct` write whose effect decides whether an agent needs approval. For an agent, `check` sees what `run` gave to
   * `ctx.audit()`, in the same transaction, before it is saved. If it returns true everything is undone, and the MCP endpoint
   * asks a person instead. A request shows what a trial of `run` would change, so `review` is not needed, but `run` may
   * only touch the database. `when` completes "Needs approval when …" for agents.
   */
  needsApproval?: { when: string, check(ctx: ReviewContext, entries: AuditEntry[]): Promise<boolean> }
  /**
   * Required when `risk` is `approval`: what the operation would change, without changing anything. It runs when
   * an agent asks, inside a savepoint that is rolled back, and again right before `run` when a person approves.
   * - Take the same locks as `run`, first, so nothing can change between the two.
   * - Throw what `run` would refuse, so that an impossible request is never stored.
   * - Return exactly what `run` gives to `ctx.audit()`, and let it show every input that has an effect. Leave
   *   out what differs each time, such as new ids or times. Anything else that `run` audits undoes the approval.
   */
  review?(ctx: ReviewContext, input: z.output<Input>): Promise<AuditEntry[]>
  /**
   * Exact places in `before` and `after` that may change while a request waits, such as `variants.*.stock`, where `*` is any
   * name or place in a list. They are shown, but a difference in them does not make the request stale.
   */
  volatile?: readonly string[]
  /** Exact places in `after` with the reference of something that the operation makes, which is another one each time. */
  newReferences?: readonly string[]
  /** More for the person who decides, read each time they look. It is only shown, never compared. */
  facts?(ctx: ReviewContext, input: z.output<Input>, changes: AuditEntry[]): Promise<ReviewFacts>
  /**
   * Slow work that needs no database, such as a download, done before the transaction opens so that it holds
   * no connection. Permission and input are already checked. `run` gets the result.
   * An `approval` operation cannot have it: approving runs inside the transaction that decides.
   */
  prepare?(ctx: PrepareContext, input: z.output<Input>): Promise<Prepared>
  run(ctx: OperationContext, input: z.output<Input>, prepared: Prepared): Promise<Output>
}

export type AnyOperation = Operation<string, z.ZodType, unknown>

/** Whether a request for approval of it can exist. */
export const canNeedApproval = ({ risk, needsApproval }: Pick<AnyOperation, 'risk' | 'needsApproval'>) => risk === 'approval' || !!needsApproval

export function defineOperation<const Name extends string, Input extends z.ZodType, Output, Prepared = undefined>(
  operation: Operation<Name, Input, Output, Prepared>,
): Operation<Name, Input, Output, Prepared> {
  if (!/^[a-z]+(?:-[a-z]+)*\.[a-z]+(?:-[a-z]+)*$/.test(operation.name)) throw new Error(`Bad operation name: ${operation.name}`)
  return operation
}
