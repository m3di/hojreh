import { and, eq, notInArray } from 'drizzle-orm'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { Language } from '../../../shared/languages'
import { toReference } from '../../../shared/references'
import { toSlug } from '../../../shared/search'
import type { Translated } from '../../../shared/translated'
import { slugs } from '../../db/schema'
import type { OperationContext, ReviewContext } from '../define'
import { OperationError } from '../errors'

type Kind = 'category' | 'product' | 'page'

const MAX_LENGTH = 80

const OWNER = { category: 'categoryId', product: 'productId', page: 'pageId' } as const
const PREFIX = { category: 'C', product: 'P', page: 'T' } as const
const ownerColumn = (kind: Kind) => slugs[OWNER[kind]]

/**
 * Works out the new addresses of a product, category or page and reserves them. Languages without an address get one
 * from the title. An address belongs to one thing in all languages, so it never leads to two pages.
 */
export async function saveSlugs(ctx: OperationContext, target: {
  kind: Kind
  id: number
  current: Translated
  patch?: Partial<Record<Language, string | null>>
  title: Translated
  /** Forget old addresses instead of redirecting: for what was never public. */
  forgetOld?: boolean
}): Promise<Translated> {
  const { kind, id, current, patch = {}, title } = target
  const next: Translated = {}
  const chosen: { language: Language, slug: string }[] = []
  const automatic: { language: Language, slug: string }[] = []
  for (const language of LANGUAGE_CODES) {
    const wanted = patch[language]
    if (wanted) {
      const slug = toSlug(wanted, MAX_LENGTH)
      if (!slug) throw new OperationError('invalid_input', `The slug ${JSON.stringify(wanted)} has no letters or digits.`)
      chosen.push({ language, slug })
    }
    else if (current[language] && wanted === undefined) {
      next[language] = current[language]
    }
    else if (title[language]) {
      automatic.push({ language, slug: toSlug(title[language], MAX_LENGTH - 5) || `${kind}-${id}` })
    }
  }
  // Reserved in the order of the addresses, whatever their language, so that two changes that want each other's do
  // not wait for each other. A suffix can still break the order; the runner then tries again.
  const bySlug = (a: { slug: string }, b: { slug: string }) => a.slug < b.slug ? -1 : 1
  for (const { language, slug } of chosen.sort(bySlug)) {
    if (!await claim(ctx, kind, id, slug)) throw await taken(ctx, kind, slug)
    next[language] = slug
  }
  for (const { language, slug } of automatic.sort(bySlug)) next[language] = await claimFree(ctx, kind, id, slug)
  if (target.forgetOld) {
    const kept = Object.values(next)
    await ctx.db.delete(slugs).where(and(eq(slugs.kind, kind), eq(ownerColumn(kind), id), kept.length ? notInArray(slugs.slug, kept) : undefined))
  }
  return next
}

/** Reserves an address. False when it belongs to something else, now or through a redirect. */
async function claim(ctx: OperationContext, kind: Kind, id: number, slug: string): Promise<boolean> {
  const added = await ctx.db.insert(slugs).values({ kind, slug, [OWNER[kind]]: id }).onConflictDoNothing().returning({ slug: slugs.slug })
  if (added.length) return true
  return (await findSlug(ctx, kind, slug)) === id
}

async function claimFree(ctx: OperationContext, kind: Kind, id: number, base: string): Promise<string> {
  for (let number = 1; number <= 20; number++) {
    const slug = number === 1 ? base : `${base}-${number}`
    if (await claim(ctx, kind, id, slug)) return slug
  }
  // The id is unique, so this can only be taken by someone who chose it on purpose.
  const slug = `${toSlug(base, MAX_LENGTH - 12)}-${kind[0]}${id}`
  if (await claim(ctx, kind, id, slug)) return slug
  throw await taken(ctx, kind, slug)
}

async function taken(ctx: OperationContext, kind: Kind, slug: string) {
  const owner = await findSlug(ctx, kind, slug)
  const ref = owner === null ? `another ${kind}` : toReference(PREFIX[kind], owner)
  return new OperationError('conflict', `The address "${slug}" belongs to ${ref}, or was its address before and still redirects there. Choose another.`, {
    reason: 'slug_taken', slug, usedBy: ref,
  })
}

/** What an address leads to, whether it is current or old. */
export async function findSlug(ctx: OperationContext, kind: Kind, slug: string): Promise<number | null> {
  const [row] = await ctx.db.select({ id: ownerColumn(kind) }).from(slugs).where(and(eq(slugs.kind, kind), eq(slugs.slug, slug)))
  return row?.id ?? null
}

/** Old addresses that redirect to this product, category or page. */
export async function oldSlugs(ctx: ReviewContext, kind: Kind, id: number, current: Translated): Promise<string[]> {
  const rows = await ctx.db.select({ slug: slugs.slug }).from(slugs)
    .where(and(eq(slugs.kind, kind), eq(ownerColumn(kind), id))).orderBy(slugs.createdAt, slugs.slug)
  return rows.map(row => row.slug).filter(slug => !Object.values(current).includes(slug))
}
