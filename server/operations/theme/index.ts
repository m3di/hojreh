import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { readDocument } from '../../../shared/documents'
import { generatePalette } from '../../../shared/theme/palette'
import { themeDocument, themeJsonSchema } from '../../../shared/theme/schema'
import type { Theme } from '../../../shared/theme/schema'
import { toReference } from '../../../shared/references'
import { themeDraft, themeVersions } from '../../db/schema'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { patchWith, readDocumentRow, writeDocumentRow } from '../document-row'
import { OperationError } from '../errors'
import { noInput, patchInput } from '../inputs'
import { mediaNamedIn, missingMedia, requireMedia } from '../media/view'

/** The live theme: the highest published version, or the defaults (version 0) on a new shop. */
export async function readPublishedTheme(ctx: OperationContext): Promise<{ version: number, theme: Theme }> {
  const [row] = await ctx.db.select().from(themeVersions).orderBy(desc(themeVersions.version)).limit(1)
  return { version: row?.version ?? 0, theme: readDocument(themeDocument, row?.doc) }
}

/** What the editor of a draft needs back: the document and what the palette had to change. */
function draftResult({ doc, revision }: { doc: Theme, revision: number }) {
  return { theme: doc, revision, colorAdjustments: generatePalette(doc.style.palette).adjustments }
}

export const describeTheme = defineOperation({
  name: 'theme.describe',
  description: 'The JSON schema of the theme document: every style, variant and section option.',
  kind: 'read',
  input: noInput,
  permission: 'theme.read',
  risk: 'direct',
  run: async () => ({ schema: themeJsonSchema() }),
})

export const getThemeDraft = defineOperation({
  name: 'theme.get-draft',
  description: 'The theme being edited, its revision, and colors that were adjusted to stay readable.',
  kind: 'read',
  input: noInput,
  permission: 'theme.read',
  risk: 'direct',
  run: async ctx => draftResult(await readDocumentRow(ctx, themeDraft, themeDocument)),
})

export const updateThemeDraft = defineOperation({
  name: 'theme.update-draft',
  description: 'Changes the theme draft. Visitors see nothing until it is published.',
  kind: 'write',
  input: patchInput,
  permission: 'theme.write',
  risk: 'direct',
  async run(ctx, { patch, expectedRevision }) {
    let before: unknown
    const saved = await writeDocumentRow(ctx, themeDraft, themeDocument, {
      target: 'theme/draft', expectedRevision, next: (current) => {
        before = current
        return patchWith(patch)(current)
      },
    })
    // Only what is new: a restored draft may name media that are gone, and must still be editable.
    const known = new Set(mediaNamedIn(before))
    await requireMedia(ctx, mediaNamedIn(saved.doc).filter(id => !known.has(id)))
    return draftResult(saved)
  },
})

export const publishTheme = defineOperation({
  name: 'theme.publish',
  description: 'Makes the theme draft live as a new version.',
  kind: 'write',
  input: z.strictObject({
    expectedRevision: z.int().min(0).optional().describe('The draft revision that was reviewed'),
    note: z.string().trim().max(200).optional(),
  }),
  permission: 'theme.publish',
  risk: 'approval',
  async run(ctx, { expectedRevision, note }) {
    // The lock on the draft also makes version numbers safe: every publish takes it first.
    const draft = await readDocumentRow(ctx, themeDraft, themeDocument, { lock: true })
    if (expectedRevision !== undefined && expectedRevision !== draft.revision) {
      throw new OperationError('conflict', 'The draft changed after it was reviewed', {
        expectedRevision, revision: draft.revision,
      })
    }
    const live = await readPublishedTheme(ctx)
    const version = live.version + 1
    await ctx.db.insert(themeVersions).values({
      version, doc: draft.doc, note, publishedAt: ctx.now, publishedBy: 'staffId' in ctx.actor ? ctx.actor.staffId : null,
    })
    ctx.audit({
      target: 'theme/published',
      before: { version: live.version, theme: live.theme },
      after: { version, theme: draft.doc },
    })
    return { version }
  },
})

export const listThemeVersions = defineOperation({
  name: 'theme.list-versions',
  description: 'Published theme versions, newest first. The first one is live.',
  kind: 'read',
  input: z.strictObject({ limit: z.int().min(1).max(50).default(20) }),
  permission: 'theme.read',
  risk: 'direct',
  run: (ctx, { limit }) => ctx.db
    .select({ version: themeVersions.version, note: themeVersions.note, publishedAt: themeVersions.publishedAt })
    .from(themeVersions).orderBy(desc(themeVersions.version)).limit(limit),
})

export const restoreTheme = defineOperation({
  name: 'theme.restore',
  description: 'Copies a published version into the draft, replacing it. Publish to make it live again. missingMedia lists '
    + 'images and videos that it names but that were deleted since: replace them before publishing.',
  kind: 'write',
  input: z.strictObject({ version: z.int().min(1), expectedRevision: z.int().min(0).optional() }),
  permission: 'theme.write',
  risk: 'direct',
  async run(ctx, { version, expectedRevision }) {
    const [row] = await ctx.db.select().from(themeVersions).where(eq(themeVersions.version, version))
    if (!row) throw new OperationError('not_found', `There is no theme version ${version}`)
    const saved = await writeDocumentRow(ctx, themeDraft, themeDocument, {
      target: 'theme/draft', expectedRevision, next: () => readDocument(themeDocument, row.doc),
    })
    const missing = await missingMedia(ctx, mediaNamedIn(saved.doc))
    return { ...draftResult(saved), missingMedia: missing.map(id => toReference('M', id)) }
  },
})

export const themeOperations = [
  describeTheme, getThemeDraft, updateThemeDraft, publishTheme, listThemeVersions, restoreTheme,
] as const
