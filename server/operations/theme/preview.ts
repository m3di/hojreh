import { and, eq, gt, isNull, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import { readDocument } from '../../../shared/documents'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { Language } from '../../../shared/languages'
import { pageDocument } from '../../../shared/pages'
import { contentPath, homePath } from '../../../shared/paths'
import { referenceField, toReference } from '../../../shared/references'
import { settingsDocument } from '../../../shared/settings'
import { PAGE_IDS, themeDocument } from '../../../shared/theme/schema'
import { mcpConnections, pages, settings, staff, themeDraft, themePreviews } from '../../db/schema'
import { getConfig } from '../../runtime'
import { hashToken, newToken } from '../../security/tokens'
import { staffIdOf } from '../actor'
import { slugInput } from '../catalog/inputs'
import { readerFor } from '../catalog/storefront'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { readDocumentRow } from '../document-row'
import { OperationError } from '../errors'
import { productNotes, publicVariants } from '../storefront/links'
import { readContentPage } from '../storefront/pages'
import { resolveSections } from '../storefront/sections'

const LIFE = 24 * 60 * 60 * 1000

async function previewPath(ctx: OperationContext, language: Language, page?: number): Promise<string> {
  if (page === undefined) return homePath(language)
  const [row] = await ctx.db.select({ draft: pages.draft }).from(pages).where(eq(pages.id, page))
  if (!row) throw new OperationError('not_found', `There is no page ${toReference('T', page)}. pages.list shows what exists.`)
  const { slug } = readDocument(pageDocument, row.draft)
  return contentPath(language, slug[language] ?? Object.values(slug)[0]!)
}

export const createPreview = defineOperation({
  name: 'theme.preview',
  description: 'Makes a private link that shows the shop with the current theme draft for 24 hours. Later changes to the draft show there too. Anyone with the link can see it.',
  kind: 'write',
  input: z.strictObject({
    language: z.enum(LANGUAGE_CODES).optional().describe('The shop\'s default language when left out'),
    page: referenceField('T', 'Open this page of the shop\'s own instead of the homepage').optional(),
  }),
  permission: 'theme.write',
  risk: 'direct',
  destructive: false,
  async run(ctx, { language, page }) {
    const { doc } = await readDocumentRow(ctx, settings, settingsDocument)
    if (language && !doc.languages.enabled.includes(language)) {
      throw new OperationError('invalid_input', `The shop does not use ${language}. Use one of: ${doc.languages.enabled.join(', ')}`)
    }
    const path = await previewPath(ctx, language ?? doc.languages.default, page)
    const token = newToken('preview')
    ctx.markSecret(token)
    const expiresAt = new Date(ctx.now.getTime() + LIFE)
    await ctx.db.delete(themePreviews).where(lt(themePreviews.expiresAt, ctx.now))
    await ctx.db.insert(themePreviews).values({
      tokenHash: hashToken(token),
      staffId: staffIdOf(ctx.actor),
      connectionId: ctx.actor.type === 'mcp' ? ctx.actor.connectionId : null,
      expiresAt,
    })
    ctx.audit({ target: 'theme/preview', after: { expiresAt } })
    return { url: `${getConfig().url}${path}?preview=${token}`, expiresAt }
  },
})

/** Refuses unless the link still works, and so do the account and the connection that made it. */
async function checkPreview(ctx: OperationContext, token: string): Promise<void> {
  const [row] = await ctx.db.select({ expiresAt: themePreviews.expiresAt }).from(themePreviews)
    .leftJoin(staff, eq(staff.id, themePreviews.staffId))
    .leftJoin(mcpConnections, eq(mcpConnections.id, themePreviews.connectionId))
    .where(and(
      eq(themePreviews.tokenHash, hashToken(token)),
      gt(themePreviews.expiresAt, ctx.now),
      isNull(staff.disabledAt),
      or(isNull(themePreviews.connectionId), isNull(mcpConnections.revokedAt)),
    ))
  if (!row) throw new OperationError('not_found', 'This preview link has expired')
}

/*
 * The reads below show unpublished work to whoever holds a link. They are not in the registry, so they
 * cannot be called by name, and they check the link themselves.
 */

export const getPreviewShop = defineOperation({
  name: 'theme.get-preview-shop',
  description: 'Like storefront.get-shop, with the draft.',
  kind: 'read',
  input: z.strictObject({ token: z.string().max(200) }),
  permission: 'public',
  risk: 'never',
  async run(ctx, { token }) {
    await checkPreview(ctx, token)
    const { doc } = await readDocumentRow(ctx, settings, settingsDocument)
    const { doc: theme } = await readDocumentRow(ctx, themeDraft, themeDocument)
    return { settings: doc, themeVersion: 0, style: theme.style, ...await publicVariants(ctx, theme.variants, doc.languages), preview: true as boolean }
  },
})

export const getPreviewPage = defineOperation({
  name: 'theme.get-preview-page',
  description: 'Like storefront.get-page, with the draft.',
  kind: 'read',
  input: z.strictObject({ token: z.string().max(200), page: z.enum(PAGE_IDS), language: z.enum(LANGUAGE_CODES).optional() }),
  permission: 'public',
  risk: 'never',
  async run(ctx, { token, page, language }) {
    await checkPreview(ctx, token)
    const { doc: theme } = await readDocumentRow(ctx, themeDraft, themeDocument)
    return { sections: await resolveSections(ctx, await readerFor(ctx, language), theme.composition[page].sections, { keepEmpty: true }) }
  },
})

export const getPreviewProductNotes = defineOperation({
  name: 'theme.get-preview-product-notes',
  description: 'Like storefront.get-product-notes, with the draft.',
  kind: 'read',
  input: z.strictObject({ token: z.string().max(200), language: z.enum(LANGUAGE_CODES) }),
  permission: 'public',
  risk: 'never',
  async run(ctx, { token, language }) {
    await checkPreview(ctx, token)
    const { doc: theme } = await readDocumentRow(ctx, themeDraft, themeDocument)
    return productNotes(theme.variants, await readerFor(ctx, language))
  },
})

export const getPreviewContentPage = defineOperation({
  name: 'theme.get-preview-content-page',
  description: 'Like storefront.get-content-page, with the drafts of pages.',
  kind: 'read',
  input: z.strictObject({ token: z.string().max(200), language: z.enum(LANGUAGE_CODES), slug: slugInput }),
  permission: 'public',
  risk: 'never',
  async run(ctx, { token, language, slug }) {
    await checkPreview(ctx, token)
    return readContentPage(ctx, await readerFor(ctx, language), slug, { draft: true })
  },
})
