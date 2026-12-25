import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { readDocument } from '../../shared/documents'
import type { DocumentDefinition } from '../../shared/documents'
import { mergePatch } from '../../shared/merge-patch'
import type { selling, settings, themeDraft } from '../db/schema'
import type { OperationContext, ReviewContext } from './define'
import { OperationError } from './errors'
import { publicIssues } from './runner'

/** Tables that hold one JSON document in one row: `id = 1`, `doc`, `revision`, `updated_at`. */
type DocumentTable = typeof settings | typeof themeDraft | typeof selling

/** The stored document, or the defaults at revision 0 before the first save. */
export async function readDocumentRow<Schema extends z.ZodType>(
  ctx: ReviewContext,
  table: DocumentTable,
  definition: DocumentDefinition<Schema>,
  options: { lock?: boolean } = {},
) {
  if (options.lock) {
    // The row must exist to be locked, so that two first saves cannot overwrite each other.
    await ctx.db.insert(table).values({ doc: readDocument(definition, undefined), revision: 0 }).onConflictDoNothing()
  }
  const query = ctx.db.select().from(table).where(eq(table.id, 1))
  const [row] = await (options.lock ? query.for('update') : query)
  return { doc: readDocument(definition, row?.doc), revision: row?.revision ?? 0, stored: row?.doc }
}

/** Replaces the document. `expectedRevision` refuses to overwrite a change the caller has not seen. */
export async function writeDocumentRow<Schema extends z.ZodType>(
  ctx: OperationContext,
  table: DocumentTable,
  definition: DocumentDefinition<Schema>,
  change: { target: string, expectedRevision?: number, next: (current: z.output<Schema>) => unknown },
) {
  const current = await readDocumentRow(ctx, table, definition, { lock: true })
  if (change.expectedRevision !== undefined && change.expectedRevision !== current.revision) {
    throw new OperationError('conflict', `${change.target} was changed in the meantime. Read it again and repeat the change.`, {
      reason: 'stale_revision', expectedRevision: change.expectedRevision, revision: current.revision,
    })
  }
  const parsed = definition.schema.safeParse(change.next(current.doc))
  if (!parsed.success) {
    throw new OperationError('invalid_input', `The change would make an invalid ${definition.name}`, { issues: publicIssues(parsed.error) })
  }
  const revision = current.revision + 1
  await ctx.db.update(table).set({ doc: parsed.data, revision, updatedAt: ctx.now }).where(eq(table.id, 1))
  // What was stored, not what this release understood of it: after a rollback the two can differ.
  ctx.audit({ target: change.target, before: current.stored, after: parsed.data })
  return { doc: parsed.data, revision }
}

export const patchWith = (patch: unknown) => (current: unknown) => mergePatch(current, patch)
