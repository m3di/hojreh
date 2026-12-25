import { and, asc, eq, gte } from 'drizzle-orm'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { Language } from '../../../shared/languages'
import { parseReference } from '../../../shared/references'
import { auditLog, products } from '../../db/schema'
import type { ProductOption } from '../../db/schema'
import type { AuditEntry, ReviewContext, ReviewFacts } from '../define'

/** How far back an agent's own changes are looked at. */
const WINDOW = 30 * 24 * 60 * 60 * 1000

/** What customers read about a variant, such as `Size: Full`, in every language. */
type Texts = Record<Language, string>
export interface Offer { ref: string, price: number, texts?: Texts }
export interface Step {
  byAgent: boolean
  /** A person published the product, or saved or approved a change of its variants: they agreed to all of them. */
  trustAll?: boolean
  before: Offer[]
  after: Offer[]
}
export interface Findings {
  /** Cost less than half of what they did. */
  drops: { ref: string, was: number, price: number }[]
  /** Are something else than they were, on a product where that makes a difference in price. */
  moves: { ref: string, price: number, was: Texts, becomes: Texts }[]
}

interface State { status?: string, options?: ProductOption[], variants?: { ref: string, price: number, options?: Record<string, string> }[] }

/** The variants in an audit entry. Those of a change of many prices have no options, and so no texts. */
function offersIn(value: unknown): Offer[] {
  const { options, variants = [] } = (value ?? {}) as State
  return variants.map(({ ref, price, options: chosen }) => {
    if (!options || !chosen) return { ref, price }
    // Sorted, because the order of the options does not change what a variant is.
    const text = (language: Language) => options.map(({ key, name, values }) =>
      `${name[language] ?? '—'}: ${values.find(item => item.key === chosen[key])?.label[language] ?? '—'}`).sort().join(' / ')
    return { ref, price, texts: Object.fromEntries(LANGUAGE_CODES.map(language => [language, text(language)])) as Texts }
  })
}

const sameTexts = (a?: Texts, b?: Texts) => !a || !b || LANGUAGE_CODES.every(language => a[language] === b[language])

/**
 * Compares the last step with the variants before agents touched them. What a person saved or agreed to counts from
 * then on; what agents did does not, so many small steps are one large one. A variant that an agent added is
 * compared with the dearest one, or it could offer the same thing as that one for less.
 */
export function compareOffers(steps: Step[]): Findings {
  const trusted = new Map<string, Omit<Offer, 'ref'>>()
  for (const { byAgent, trustAll, before, after } of steps) {
    const old = new Map(before.map(offer => [offer.ref, offer]))
    if (!byAgent) {
      for (const { ref, price, texts } of after) {
        const was = old.get(ref)
        if (trustAll || was?.price !== price || !sameTexts(was.texts, texts)) trusted.set(ref, { price, texts: texts ?? trusted.get(ref)?.texts })
      }
      continue
    }
    for (const { ref, price, texts } of before) trusted.set(ref, { price, texts, ...withoutEmpty(trusted.get(ref)) })
    const dearest = Math.max(...before.map(({ ref }) => trusted.get(ref)!.price))
    for (const { ref, texts, price } of after) if (!trusted.has(ref)) trusted.set(ref, { price: before.length ? dearest : price, texts })
    // While all cost the same, it makes no difference which one is which.
    if (new Set(after.map(({ ref }) => trusted.get(ref)!.price)).size === 1) {
      for (const { ref, texts } of after) if (texts) trusted.get(ref)!.texts = texts
    }
  }
  const last = steps.at(-1)!.after
  return {
    drops: last.flatMap(({ ref, price }) => {
      const was = trusted.get(ref)?.price ?? price
      return price * 2 < was ? [{ ref, was, price }] : []
    }),
    moves: last.flatMap(({ ref, price, texts }) => {
      const was = trusted.get(ref)?.texts
      return sameTexts(was, texts) ? [] : [{ ref, price, was: was!, becomes: texts! }]
    }),
  }
}

const withoutEmpty = (offer?: Omit<Offer, 'ref'>) => offer && (offer.texts ? offer : { price: offer.price })

/** Operations that are about variants. Whoever runs or approves one looks at all of them. */
const ABOUT_VARIANTS = new Set(['catalog.set-variants', 'catalog.update-variants', 'catalog.change-prices'])

const publishes = (before: unknown, after: unknown) => (after as State | null)?.status === 'active' && (before as State | null)?.status !== 'active'

/** What visitors would see. A product that was never on the shop may cost anything. */
async function findingsFor(ctx: ReviewContext, { target, before, after }: AuditEntry): Promise<Findings> {
  const nothing: Findings = { drops: [], moves: [] }
  const [old, next] = [offersIn(before), offersIn(after)]
  // A new description or photo does not need a person, whatever happened to the prices earlier.
  if (JSON.stringify(old) === JSON.stringify(next) && !publishes(before, after)) return nothing
  const [product] = await ctx.db.select({ status: products.status, publishedAt: products.publishedAt }).from(products)
    .where(eq(products.id, parseReference('P', target)!))
  // The change is made already when an operation is checked, but not when a person looks at a request.
  const status = (after as State).status ?? product?.status
  if (status !== 'active' || !product?.publishedAt) return nothing
  const since = new Date(Math.max(product.publishedAt.getTime(), ctx.now.getTime() - WINDOW))
  const rows = await ctx.db.select({ operation: auditLog.operation, actor: auditLog.actorType, before: auditLog.before, after: auditLog.after }).from(auditLog)
    .where(and(eq(auditLog.target, target), gte(auditLog.at, since))).orderBy(asc(auditLog.id))
  const earlier = rows.map(row => ({
    byAgent: row.actor === 'mcp',
    trustAll: ABOUT_VARIANTS.has(row.operation) || publishes(row.before, row.after),
    before: offersIn(row.before),
    after: offersIn(row.after),
  }))
  return compareOffers([...earlier.filter(step => step.before.length), { byAgent: true, before: old, after: next }])
}

/** For every operation that can change what visitors pay for one product, or what they get for it. */
export const needsApprovalForOffer = {
  when: 'a price of a product that is or was on the shop falls by more than half, also in several steps, or when variants with different prices get '
    + 'other options or other names for them, translations included',
  check: async (ctx: ReviewContext, entries: AuditEntry[]) =>
    (await Promise.all(entries.map(entry => findingsFor(ctx, entry)))).some(({ drops, moves }) => drops.length || moves.length),
}

/** The state before all of the agent's steps, which the last step alone would not show. */
export async function offerFacts(ctx: ReviewContext, _input: unknown, [entry]: AuditEntry[]): Promise<ReviewFacts> {
  const [row] = await ctx.db.select({ title: products.title }).from(products).where(eq(products.id, parseReference('P', entry!.target)!))
  const { drops, moves } = await findingsFor(ctx, entry!)
  const [largest] = drops.sort((a, b) => a.price / a.was - b.price / b.was)
  return {
    summary: largest && [
      { name: 'variant', value: largest.ref },
      { name: 'price-was', value: largest.was, kind: 'money' },
      { name: 'price-next', value: largest.price, kind: 'money' },
    ],
    notes: moves.length ? ['variants-become'] : [],
    variants: moves.map(({ ref, price, was, becomes }) => ({
      ref, price, texts: LANGUAGE_CODES.filter(language => was[language] !== becomes[language])
        .map(language => ({ language, was: was[language], becomes: becomes[language] })),
    })),
    titles: row && { [entry!.target]: row.title },
  }
}
