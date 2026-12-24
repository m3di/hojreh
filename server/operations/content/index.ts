import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { sections as sectionTypes } from '../../../app/sections'
import { readDocument } from '../../../shared/documents'
import { LANGUAGE_CODES } from '../../../shared/languages'
import { pageDocument } from '../../../shared/pages'
import type { PageContent } from '../../../shared/pages'
import { contentPath } from '../../../shared/paths'
import { referenceField, toReference } from '../../../shared/references'
import { sectionId } from '../../../shared/theme/section'
import { mergeTranslated, translatedPatch } from '../../../shared/translated'
import { pages } from '../../db/schema'
import { checkRevision } from '../catalog/categories'
import { revisionField, textFields, titleField } from '../catalog/inputs'
import { requireCatalogReferences } from '../catalog/references'
import { oldSlugs, saveSlugs } from '../catalog/slugs'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'
import { mediaNamedIn, requireMedia } from '../media/view'
import { publicIssues } from '../runner'

/**
 * The shop's own pages, such as About, Contact, Shipping and Returns. They work like the theme: changes go to a draft,
 * and a person puts it live. Their body is a list of the same sections that the homepage has.
 */
type Row = typeof pages.$inferSelect

const statusOf = (row: Row) => row.published === null ? 'draft' as const : 'published' as const

const summary = (row: Row, content = readDocument(pageDocument, row.draft)) => ({
  ref: toReference('T', row.id),
  title: content.title,
  slug: content.slug,
  status: statusOf(row),
  /** The draft differs from what visitors see. */
  unpublishedChanges: row.publishedRevision !== null && row.publishedRevision !== row.revision,
  revision: row.revision,
})

const pageView = (row: Row) => {
  const { schemaVersion: _, ...content } = readDocument(pageDocument, row.draft)
  const paths = Object.fromEntries(LANGUAGE_CODES.flatMap(code => content.slug[code] ? [[code, contentPath(code, content.slug[code])]] : []))
  return { ...summary(row), ...content, paths, publishedAt: row.publishedAt }
}

async function requirePage(ctx: ReviewContext, id: number, options: { lock?: boolean } = {}): Promise<Row> {
  const query = ctx.db.select().from(pages).where(eq(pages.id, id))
  const [row] = await (options.lock ? query.for('update') : query)
  if (!row) throw new OperationError('not_found', `There is no page ${toReference('T', id)}. pages.list shows what exists.`)
  return row
}

const read = { kind: 'read', permission: 'theme.read', risk: 'direct' } as const

export const listPages = defineOperation({
  ...read,
  name: 'pages.list',
  description: 'The shop\'s own pages, such as About or Shipping, with their addresses and whether they are published.',
  input: noInput,
  run: async ctx => ({ pages: (await ctx.db.select().from(pages).orderBy(pages.id)).map(row => summary(row)) }),
})

export const getPage = defineOperation({
  ...read,
  name: 'pages.get',
  description: 'The draft of one page with its sections, and the old addresses that redirect to it.',
  input: z.strictObject({ page: referenceField('T') }),
  async run(ctx, { page }) {
    const view = pageView(await requirePage(ctx, page))
    return { ...view, oldSlugs: await oldSlugs(ctx, 'page', page, view.slug) }
  },
})

const sectionsField = z.array(z.strictObject({
  id: sectionId.optional().describe('Made from the type when left out'),
  type: z.enum(sectionTypes.map(section => section.type) as [string, ...string[]]),
  hidden: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).default({}).describe('What this type takes: theme.describe with part "sections"'),
})).max(40).describe('The body, as all its sections in order. The title already stands above them. rich-text is for text, with a heading for '
  + 'each part; theme.describe with part "sections" lists every type and its settings')

const { slug, seoTitle, seoDescription } = textFields
const fields = {
  slug: translatedPatch(200).optional().describe(slug.description!),
  seoTitle,
  seoDescription,
}

interface Patch {
  title?: z.output<ReturnType<typeof translatedPatch>>
  slug?: z.output<ReturnType<typeof translatedPatch>>
  seoTitle?: z.output<ReturnType<typeof translatedPatch>>
  seoDescription?: z.output<ReturnType<typeof translatedPatch>>
  sections?: z.output<typeof sectionsField>
}

function withIds(sections: z.output<typeof sectionsField>) {
  const used = new Set(sections.map(section => section.id))
  return sections.map((section) => {
    if (section.id) return section
    let number = 1
    while (used.has(`${section.type}-${number}`)) number++
    const id = `${section.type}-${number}`
    used.add(id)
    return { ...section, id }
  })
}

/** The page with the changes, checked like a theme: what it newly names must exist. */
async function changed(ctx: OperationContext, id: number, current: PageContent, patch: Patch, wasPublished: boolean): Promise<PageContent> {
  const title = mergeTranslated(current.title, patch.title)
  if (!Object.keys(title).length) throw new OperationError('invalid_input', 'A page needs a title in at least one language.')
  const parsed = pageDocument.schema.safeParse({
    ...current,
    title,
    seoTitle: mergeTranslated(current.seoTitle, patch.seoTitle),
    seoDescription: mergeTranslated(current.seoDescription, patch.seoDescription),
    ...patch.sections ? { sections: withIds(patch.sections) } : {},
  })
  if (!parsed.success) throw new OperationError('invalid_input', 'The change would make an invalid page', { issues: publicIssues(parsed.error) })
  const known = new Set(mediaNamedIn(current.sections))
  await requireMedia(ctx, mediaNamedIn(parsed.data.sections).filter(item => !known.has(item)))
  await requireCatalogReferences(ctx, current.sections, parsed.data.sections)
  return { ...parsed.data, slug: await saveSlugs(ctx, { kind: 'page', id, current: current.slug, patch: patch.slug, title, forgetOld: !wasPublished }) }
}

const write = { kind: 'write', permission: 'theme.write', risk: 'direct', destructive: false } as const

export const createPage = defineOperation({
  ...write,
  name: 'pages.create',
  description: 'Adds a page of the shop\'s own, such as About, Contact, Shipping or Returns, as a draft. Visitors see it after pages.publish. '
    + 'Link to it with its reference, for example with theme.set-links. Use only facts that the shop gave you, above all for shipping and returns.',
  input: z.strictObject({ title: titleField('Title of the page'), ...fields, sections: sectionsField.default([]) }),
  async run(ctx, patch) {
    const empty = readDocument(pageDocument, undefined)
    const [{ id }] = await ctx.db.insert(pages).values({ draft: empty, createdAt: ctx.now, updatedAt: ctx.now }).returning({ id: pages.id }) as [{ id: number }]
    const draft = await changed(ctx, id, empty, patch, false)
    const [row] = await ctx.db.update(pages).set({ draft }).where(eq(pages.id, id)).returning()
    ctx.audit({ target: toReference('T', id), after: draft })
    return pageView(row!)
  },
})

export const updatePage = defineOperation({
  ...write,
  name: 'pages.update',
  description: 'Changes the draft of a page. Send only what changes; sections are replaced as a whole list. A published page stays as it is until pages.publish.',
  input: z.strictObject({
    page: referenceField('T'), expectedRevision: revisionField, title: titleField('Title of the page').optional(), ...fields, sections: sectionsField.optional(),
  }),
  async run(ctx, { page: id, expectedRevision, ...patch }) {
    const row = await requirePage(ctx, id, { lock: true })
    const ref = toReference('T', id)
    checkRevision(ref, expectedRevision, row.revision)
    const draft = await changed(ctx, id, readDocument(pageDocument, row.draft), patch, row.publishedAt !== null)
    const [after] = await ctx.db.update(pages).set({ draft, revision: row.revision + 1, updatedAt: ctx.now }).where(eq(pages.id, id)).returning()
    ctx.audit({ target: ref, before: row.draft, after: draft })
    return pageView(after!)
  },
})

const decided = { kind: 'write', permission: 'theme.publish', risk: 'approval' } as const
const titlesOf = async (ctx: ReviewContext, id: number) =>
  ({ titles: { [toReference('T', id)]: readDocument(pageDocument, (await requirePage(ctx, id)).draft).title } })

async function planPublish(ctx: ReviewContext, { page, expectedRevision }: { page: number, expectedRevision?: number }) {
  const row = await requirePage(ctx, page, { lock: true })
  const ref = toReference('T', page)
  checkRevision(ref, expectedRevision, row.revision)
  const content = readDocument(pageDocument, row.draft)
  return { row, content, change: { target: `${ref}/published`, before: row.published, after: content } }
}

export const publishPage = defineOperation({
  ...decided,
  name: 'pages.publish',
  description: 'Shows the draft of a page to visitors, for the first time or in place of what they see now. When an address changed, the old one redirects.',
  input: z.strictObject({ page: referenceField('T'), expectedRevision: revisionField }),
  facts: (ctx, { page }) => titlesOf(ctx, page),
  review: async (ctx, input) => [(await planPublish(ctx, input)).change],
  async run(ctx, input) {
    const { row, content, change } = await planPublish(ctx, input)
    const [after] = await ctx.db.update(pages).set({ published: content, publishedRevision: row.revision, publishedAt: ctx.now })
      .where(eq(pages.id, row.id)).returning()
    ctx.audit(change)
    return pageView(after!)
  },
})

async function planUnpublish(ctx: ReviewContext, id: number) {
  const row = await requirePage(ctx, id, { lock: true })
  const ref = toReference('T', id)
  if (row.published === null) throw new OperationError('conflict', `${ref} is not published.`, { reason: 'not_published' })
  return { target: `${ref}/published`, before: row.published }
}

export const unpublishPage = defineOperation({
  ...decided,
  name: 'pages.unpublish',
  description: 'Takes a page off the shop and keeps its draft. Links to it disappear until it is published again.',
  input: z.strictObject({ page: referenceField('T') }),
  facts: (ctx, { page }) => titlesOf(ctx, page),
  review: async (ctx, { page }) => [await planUnpublish(ctx, page)],
  async run(ctx, { page }) {
    const change = await planUnpublish(ctx, page)
    const [after] = await ctx.db.update(pages).set({ published: null, publishedRevision: null }).where(eq(pages.id, page)).returning()
    ctx.audit(change)
    return pageView(after!)
  },
})

async function planDelete(ctx: ReviewContext, id: number) {
  const row = await requirePage(ctx, id, { lock: true })
  return { target: toReference('T', id), before: { status: statusOf(row), draft: row.draft, published: row.published } }
}

export const deletePage = defineOperation({
  ...decided,
  name: 'pages.delete',
  description: 'Deletes a page for good, with its address and redirects. Links to it disappear. To only hide it, use pages.unpublish.',
  input: z.strictObject({ page: referenceField('T') }),
  facts: (ctx, { page }) => titlesOf(ctx, page),
  review: async (ctx, { page }) => [await planDelete(ctx, page)],
  async run(ctx, { page }) {
    const change = await planDelete(ctx, page)
    await ctx.db.delete(pages).where(eq(pages.id, page))
    ctx.audit(change)
    return { deleted: change.target }
  },
})

export const contentOperations = [listPages, getPage, createPage, updatePage, publishPage, unpublishPage, deletePage] as const
