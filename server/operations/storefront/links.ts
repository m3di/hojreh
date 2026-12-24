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
      if (link.startsWith('https://')) return { href: link, name: '' }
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

export interface ShopLink { label: string, href: string }

/**
 * The theme's variants as visitors get them. The links are replaced by their addresses and texts, in each language
 * of the shop: the references and labels behind links to something unpublished must not leave the server.
 */
export async function publicVariants(ctx: OperationContext, variants: ThemeVariants, languages: { enabled: Language[], default: Language }) {
  const { headerLinks, footerLinks, ...shown } = variants
  const all = [...headerLinks, ...footerLinks]
  const look = await lookUpLinks(ctx, all.map(item => item.link))
  const inLanguage = (language: Language) => {
    const reader: Reader = { language, fallback: languages.default, enabled: languages.enabled }
    const show = (list: typeof all) => list.flatMap(({ label, link }): ShopLink[] => {
      const target = look(link, reader)
      const text = pickTranslation(label, language, languages.default) || target?.name
      return target && text ? [{ label: text, href: target.href }] : []
    })
    return { header: show(headerLinks), footer: show(footerLinks) }
  }
  const links = Object.fromEntries(languages.enabled.map(language => [language, inLanguage(language)]))
  return { variants: shown, links: links as Partial<Record<Language, ReturnType<typeof inLanguage>>> }
}
