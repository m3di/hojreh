import { createHash, createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { and, eq } from 'drizzle-orm'
import type { Database, Transaction } from '../db/client'
import { requests } from '../db/schema'
import { leaves } from '../security/redact'
import type { PrivateValues } from '../security/redact'
import type { Actor } from './actor'
import { OperationError } from './errors'

/**
 * Makes a write safe to send again after its answer was lost. The caller makes a random id for one intention and sends
 * the same id with every attempt. The id is stored in the transaction of the write, so either both are saved or none:
 * a repeat gets the answer of the first one and changes nothing. A refused or failed write leaves no trace, and may be
 * tried again with the same id. Ids are forgotten after `REQUEST_LIFE`.
 */
export interface RequestKey {
  owner: string
  /** Hash of the id. The id itself is not kept, so nobody with a copy of the database can test guesses of the input. */
  id: string
  operation: string
  input: string
}

export const REQUEST_LIFE = 24 * 60 * 60 * 1000

/** At least 128 random bits. Visitors share one owner, so their ids must be impossible to guess. */
const REQUEST_ID = /^[\w-]{22,100}$/

function ownerOf(actor: Actor): string {
  switch (actor.type) {
    case 'staff': return `staff/${actor.staffId}`
    case 'mcp': return `connection/${actor.connectionId}`
    default: return actor.type
  }
}

/** The bytes of an upload are not part of it: they are read only once. Who sends another file must use another id. */
const inputText = (input: unknown) => JSON.stringify(input, (_, value: unknown) => value instanceof Readable ? '[file]' : value) ?? ''

export function requestKey(requestId: string, actor: Actor, operation: string, input: unknown): RequestKey {
  if (!REQUEST_ID.test(requestId)) {
    throw new OperationError('invalid_input', 'A request id has 22 to 100 letters, digits, - or _, and is random', { reason: 'bad_request_id' })
  }
  return {
    owner: ownerOf(actor),
    id: createHash('sha256').update(requestId).digest('hex'),
    operation,
    input: createHmac('sha256', requestId).update(inputText(input)).digest('hex'),
  }
}

/** What the first attempt answered, or null when there was none. */
export async function findAnswer(db: Database | Transaction, key: RequestKey): Promise<{ result: unknown } | null> {
  const [row] = await db.select().from(requests).where(and(eq(requests.owner, key.owner), eq(requests.id, key.id)))
  if (!row) return null
  if (row.operation !== key.operation || row.input !== key.input) {
    throw new OperationError('conflict', 'This request id was used for something else. Use a new id for every change.', {
      reason: 'request_id_reused', ...row.operation === key.operation && !row.withheld ? { saved: row.result } : {},
    })
  }
  if (row.withheld) {
    throw new OperationError('conflict', 'This was done already. Its answer had a secret in it, which is shown only once.', { reason: 'already_done' })
  }
  return { result: row.result ?? undefined }
}

/**
 * Takes the id for this transaction. When another attempt is running this waits for its end, and then finds its answer
 * or, if that one failed, takes the id after all.
 */
export async function claimRequest(tx: Transaction, key: RequestKey, now: Date): Promise<{ result: unknown } | null> {
  const claimed = await tx.insert(requests).values({ ...key, createdAt: now }).onConflictDoNothing().returning({ id: requests.id })
  return claimed.length ? null : findAnswer(tx, key)
}

export async function storeAnswer(tx: Transaction, key: RequestKey, result: unknown, found: PrivateValues): Promise<void> {
  const texts = leaves(result)
  const withheld = [...found.secrets].some(secret => texts.some(text => text.includes(secret)))
  await tx.update(requests).set({ withheld, result: withheld ? null : result ?? null })
    .where(and(eq(requests.owner, key.owner), eq(requests.id, key.id)))
}
