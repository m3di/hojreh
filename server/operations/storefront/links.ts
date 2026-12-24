import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { readDocument } from '../../../shared/documents'
import { isLanguage } from '../../../shared/languages'
import type { Language } from '../../../shared/languages'
import { pageDocument } from '../../../shared/pages'
import { categoryPath, contentPath, homePath, productPath } from '../../../shared/paths'
import { parseReference } from '../../../shared/references'
import { toSlug } from '../../../shared/search'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import type { ThemeVariants } from '../../../shared/theme/schema'
import { pages, products } from '../../db/schema'
import { slugIn } from '../catalog/listing'
import type { Reader } from '../catalog/listing'
import { findSlug } from '../catalog/slugs'
import { loadTree } from '../catalog/tree'
import type { CategoryTree } from '../catalog/tree'
import type { OperationContext } from '../define'
import { loadMedia, publicMedia } from '../media/view'

type Kind = 'product' | 'category' | 'page'
const KINDS = { P: 'product', C: 'category', T: 'page' } as const
const PATHS = { product: productPath, category: categoryPath, page: contentPath }
const PUBLIC_PATH = /^\/(?:([a-z]{2})\/)?(product|category|page)\/([^/?#]+)\/?([?#].*)?$/

/** Empty when the address is damaged, which is then no page of ours. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  }
  catch {
    return ''
  }
}

interface Target { kind: Kind, id: number, language?: Language, rest: string }

/** What a link names, whether it is a reference or somebody pasted the path of the thing. Null for any other path. */
async function targetOf(ctx: OperationContext, link: string): Promise<Target | 'missing' | null> {
  for (const [prefix, kind] of Object.entries(KINDS)) {
    const id = parseReference(prefix as keyof typeof KINDS, link)
    if (id !== null) return { kind, id, rest: '' }
  }
  const [, language, kind, written, rest = ''] = PUBLIC_PATH.exec(link) ?? []
  if (!written) return null
  const id = await findSlug(ctx, kind as Kind, toSlug(decoded(written), 200))
  return id === null ? 'missing' : { kind: kind as Kind, id, rest, language: isLanguage(language) ? language : undefined }
}

export interface LinkTarget { href: string, name: string }

/**
 * Looks up where links lead, all at once. The function it returns gives the address and name in the reader's
 * language, or null for whatever visitors may not see: deleted, hidden, a draft, or not published yet.
 */
export async function lookUpLinks(ctx: OperationContext, links: (string | null)[], tree?: CategoryTree) {
  const targets = new Map<string, Target | 'missing' | null>()
  for (const link of new Set(links)) if (link !== null) targets.set(link, await targetOf(ctx, link))
  const ids = (kind: Kind) => [...targets.values()].flatMap(target => target && target !== 'missing' && target.kind === kind ? [target.id] : [])
  const found = new Map<string, { name: Translated, slug: Translated }>()
  if (ids('product').length) {
    const rows = await ctx.db.select({ id: products.id, name: products.title, slug: products.slug }).from(products)
      .where(and(inArray(products.id, ids('product')), eq(products.status, 'active')))
    for (const { id, ...row } of rows) found.set(`product ${id}`, row)
  }
  if (ids('category').length) {
    const { get } = tree ?? await loadTree(ctx)
    for (const id of ids('category')) {
      const node = get(id)
      if (node?.shown) found.set(`category ${id}`, node.row)
    }
  }
  if (ids('page').length) {
    const rows = await ctx.db.select({ id: pages.id, published: pages.published }).from(pages)
      .where(and(inArray(pages.id, ids('page')), isNotNull(pages.published)))
    for (const { id, published } of rows) {
      const { title, slug } = readDocument(pageDocument, published)
      found.set(`page ${id}`, { name: title, slug })
    }
  }

  return (link: string | null, reader: Reader): LinkTarget | null => {
    if (link === null) return null
    const target = targets.get(link)
    if (target === 'missing' || target === undefined) return null
    if (target === null) {
      if (link.startsWith('https://')) return { href: link, name: URL.parse(link)?.hostname ?? link }
      const inLanguage = isLanguage(link.split(/[/?#]/)[1])
      return { href: inLanguage ? link : `${homePath(reader.language)}${link === '/' ? '' : link}`, name: '' }
    }
    const row = found.get(`${target.kind} ${target.id}`)
    if (!row) return null
    const language = target.language && reader.enabled.includes(target.language) ? target.language : reader.language
    return {
      href: PATHS[target.kind](language, slugIn(row.slug, reader, language)) + target.rest,
      name: pickTranslation(row.name, reader.language, reader.fallback),
    }
  }
}

/** `label` is empty for a page such as the search that nobody gave a text: only the browser knows our texts. */
export interface ShopLink { label: string, href: string }

/**
 * The theme's variants as visitors get them. The links are replaced by their addresses and texts, in each language
 * of the shop: the references and labels behind links to something unpublished must not leave the server.
 */
export async function publicVariants(ctx: OperationContext, variants: ThemeVariants, languages: { enabled: Language[], default: Language }) {
  const { headerLinks, footerLinks, footerColumns, footerSeals, productFacts, productBlocks, ...shown } = variants
  const all = [...headerLinks, ...footerLinks, ...footerColumns.flatMap(column => column.links)]
  const pictures = await loadMedia(ctx, footerSeals.map(seal => seal.image ? parseReference('M', seal.image) : null))
  const look = await lookUpLinks(ctx, all.map(item => item.link))
  const inLanguage = (language: Language) => {
    const reader: Reader = { language, fallback: languages.default, enabled: languages.enabled }
    const show = (list: typeof all) => list.flatMap(({ label, link }): ShopLink[] => {
      const target = look(link, reader)
      return target ? [{ label: pickTranslation(label, language, languages.default) || target.name, href: target.href }] : []
    })
    const text = (value: Translated) => pickTranslation(value, language, languages.default)
    const media = publicMedia(pictures, language, languages.default)
    return {
      header: show(headerLinks),
      footer: show(footerLinks),
      columns: footerColumns.map(column => ({ title: text(column.title), links: show(column.links) })).filter(column => column.links.length),
      seals: footerSeals.map(({ name, link, imageAddress, image }) => ({
        // Never `new URL()`, which throws: this runs for every page, the panel too.
        name: text(name) || (URL.parse(link)?.hostname ?? link),
        link,
        image: imageAddress ?? media.image(image ? parseReference('M', image) : null)?.sources[0]?.url ?? null,
      })),
    }
  }
  const links = Object.fromEntries(languages.enabled.map(language => [language, inLanguage(language)]))
  /** Only product pages need these texts, so they ask for them: see `productNotes`. */
  const hasNotes = productFacts.length + productBlocks.length > 0
  return { variants: shown, hasNotes, links: links as Partial<Record<Language, ReturnType<typeof inLanguage>>> }
}

/** What the shop says on every product page, in one language. */
export function productNotes({ productFacts, productBlocks }: ThemeVariants, { language, fallback }: Reader) {
  const text = (value: Translated) => pickTranslation(value, language, fallback)
  return {
    facts: productFacts.map(({ icon, text: line }) => ({ icon, text: text(line) })).filter(item => item.text),
    blocks: productBlocks.map(({ title, body }) => ({ title: text(title), body: text(body) })).filter(item => item.title && item.body),
  }
}
