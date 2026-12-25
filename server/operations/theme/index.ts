import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { listChanges } from '../../../shared/changes'
import { readDocument } from '../../../shared/documents'
import { generatePalette } from '../../../shared/theme/palette'
import { THEME_PARTS, themeDocument, themeJsonSchema } from '../../../shared/theme/schema'
import type { Theme } from '../../../shared/theme/schema'
import { toReference } from '../../../shared/references'
import { themeDraft, themeVersions } from '../../db/schema'
import type { ReviewContext } from '../define'
import { defineOperation } from '../define'
import { patchWith, readDocumentRow, writeDocumentRow } from '../document-row'
import { OperationError } from '../errors'
import { noInput, patchInput } from '../inputs'
import { addSection, changeDraft, moveSection, removeSection, setHeader, setLinks, updateSection } from './draft'
import { applyPreset, listPresets } from './presets'
import { createPreview } from './preview'
import { mediaNamedIn, missingMedia } from '../media/view'

/** The live theme: the highest published version, or the defaults (version 0) on a new shop. */
export async function readPublishedTheme(ctx: ReviewContext): Promise<{ version: number, theme: Theme }> {
  const [row] = await ctx.db.select().from(themeVersions).orderBy(desc(themeVersions.version)).limit(1)
  return { version: row?.version ?? 0, theme: readDocument(themeDocument, row?.doc) }
}

/** What the editor of a draft needs back: the document and what the palette had to change. */
function draftResult({ doc, revision }: { doc: Theme, revision: number }) {
  return { theme: doc, revision, colorAdjustments: generatePalette(doc.style.palette).adjustments }
}

export const describeTheme = defineOperation({
  name: 'theme.describe',
  description: 'The JSON schema of the theme document: every style, variant and section option. Ask for one part to keep the answer short.',
  kind: 'read',
  input: z.strictObject({
    part: z.enum(THEME_PARTS).optional().describe('style: colors, fonts, shapes. variants: header, footer, cards. sections: what a page can hold'),
  }),
  permission: 'theme.read',
  risk: 'direct',
  run: async (_ctx, { part }) => ({ schema: themeJsonSchema(part) }),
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

export const compareTheme = defineOperation({
  name: 'theme.compare',
  description: 'What publishing the draft would change on the live shop, as its old and new values. No changes means the draft is live already.',
  kind: 'read',
  input: noInput,
  permission: 'theme.read',
  risk: 'direct',
  async run(ctx) {
    const { doc, revision } = await readDocumentRow(ctx, themeDraft, themeDocument)
    const live = await readPublishedTheme(ctx)
    const changes = listChanges(live.theme, doc)
    const at = (side: 'before' | 'after') => Object.fromEntries(changes.map(change => [change.path, change[side]]))
    return { revision, liveVersion: live.version, count: changes.length, before: at('before'), after: at('after') }
  },
})

export const updateThemeDraft = defineOperation({
  name: 'theme.update-draft',
  description: 'Changes any part of the theme draft, such as { style: { palette: { brand: "#1a6b5c" } } }. Visitors see nothing until it is published. For the header and for sections the smaller operations are easier.',
  kind: 'write',
  destructive: false,
  input: patchInput('theme.describe has the schema: its parts "style" and "variants" stand under these keys, and "sections" is what composition.home.sections can hold'),
  permission: 'theme.write',
  risk: 'direct',
  async run(ctx, { patch, expectedRevision }) {
    return draftResult(await changeDraft(ctx, patchWith(patch), expectedRevision))
  },
})

/** The lock on the draft also makes version numbers safe: every publish takes it first. */
async function planPublish(ctx: ReviewContext, { expectedRevision, note }: { expectedRevision?: number, note?: string }) {
  const draft = await readDocumentRow(ctx, themeDraft, themeDocument, { lock: true })
  if (expectedRevision !== undefined && expectedRevision !== draft.revision) {
    throw new OperationError('conflict', 'The draft changed after it was reviewed', { reason: 'stale_revision', expectedRevision, revision: draft.revision })
  }
  const live = await readPublishedTheme(ctx)
  const version = live.version + 1
  return {
    version,
    doc: draft.doc,
    change: { target: 'theme/published', before: { version: live.version, theme: live.theme }, after: { version, note, theme: draft.doc } },
  }
}

export const publishTheme = defineOperation({
  name: 'theme.publish',
  description: 'Makes the theme draft live as a new version. Earlier versions stay and can be restored.',
  kind: 'write',
  input: z.strictObject({
    expectedRevision: z.int().min(0).optional().describe('The draft revision that was reviewed'),
    note: z.string().trim().max(200).optional(),
  }),
  permission: 'theme.publish',
  risk: 'approval',
  review: async (ctx, input) => [(await planPublish(ctx, input)).change],
  async run(ctx, input) {
    const { version, doc, change } = await planPublish(ctx, input)
    await ctx.db.insert(themeVersions).values({
      version, doc, note: input.note, publishedAt: ctx.now, publishedBy: 'staffId' in ctx.actor ? ctx.actor.staffId : null,
    })
    ctx.audit(change)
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

export const discardThemeDraft = defineOperation({
  name: 'theme.discard-draft',
  description: 'Throws away every unpublished theme change: the draft becomes the live theme again.',
  kind: 'write',
  input: z.strictObject({ expectedRevision: z.int().min(0).optional().describe('The draft revision to throw away') }),
  permission: 'theme.write',
  risk: 'direct',
  async run(ctx, { expectedRevision }) {
    // The lock keeps a publish from finishing between reading the live theme and replacing the draft.
    await readDocumentRow(ctx, themeDraft, themeDocument, { lock: true })
    const live = await readPublishedTheme(ctx)
    return draftResult(await writeDocumentRow(ctx, themeDraft, themeDocument, { target: 'theme/draft', expectedRevision, next: () => live.theme }))
  },
})

export const themeOperations = [
  describeTheme, listPresets, getThemeDraft, compareTheme, applyPreset, updateThemeDraft, setHeader, setLinks, addSection, updateSection, moveSection, removeSection,
  createPreview, publishTheme, listThemeVersions, restoreTheme, discardThemeDraft,
] as const
