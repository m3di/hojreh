import { and, asc, eq, gte } from 'drizzle-orm'
import { parseReference } from '../../../shared/references'
import { auditLog, products } from '../../db/schema'
import type { AuditEntry, ReviewContext, ReviewFacts } from '../define'

/** How far back an agent's own changes are looked at. */
const WINDOW = 30 * 24 * 60 * 60 * 1000

interface Prices { ref: string, price: number }
interface Change { byAgent: boolean, before: Prices[], after: Prices[] }
export interface Drop { ref: string, was: number, price: number }

const pricesIn = (value: unknown) => (value as { variants?: Prices[] } | null)?.variants ?? []

/**
 * The variants that cost less than half of what they did before an agent touched them. `changes` are in order. What a
 * person saved or approved counts as the price from then on; what agents did does not, so many small cuts are
 * one large one. A variant that an agent added is compared with the cheapest one that was there.
 */
export function largeDrops(changes: Change[]): Drop[] {
  const trusted = new Map<string, number>()
  for (const { byAgent, before, after } of changes) {
    const old = new Map(before.map(({ ref, price }) => [ref, price]))
    const cheapest = Math.min(...before.map(({ ref, price }) => trusted.get(ref) ?? price))
    for (const { ref, price } of after) {
      if (!byAgent && old.get(ref) !== price) trusted.set(ref, price)
      else if (byAgent && !trusted.has(ref)) trusted.set(ref, old.get(ref) ?? cheapest)
    }
  }
  return changes.at(-1)!.after.flatMap(({ ref, price }) => {
    const was = trusted.get(ref) ?? price
    return Number.isFinite(was) && price * 2 < was ? [{ ref, was, price }] : []
  })
}

/** Large drops that visitors would see. A product that was never on the shop may cost anything. */
async function visibleDrops(ctx: ReviewContext, { target, before, after }: AuditEntry): Promise<Drop[]> {
  const [product] = await ctx.db.select({ status: products.status, publishedAt: products.publishedAt }).from(products)
    .where(eq(products.id, parseReference('P', target)!))
  // The change is made already when an operation is checked, but not when a person looks at a request.
  const status = (after as { status?: string }).status ?? product?.status
  if (status !== 'active' || !product?.publishedAt) return []
  const since = new Date(Math.max(product.publishedAt.getTime(), ctx.now.getTime() - WINDOW))
  const earlier = await ctx.db.select({ actor: auditLog.actorType, before: auditLog.before, after: auditLog.after }).from(auditLog)
    .where(and(eq(auditLog.target, target), gte(auditLog.at, since))).orderBy(asc(auditLog.id))
  const changes = earlier.map(row => ({ byAgent: row.actor === 'mcp', before: pricesIn(row.before), after: pricesIn(row.after) }))
  return largeDrops([...changes.filter(change => change.before.length), { byAgent: true, before: pricesIn(before), after: pricesIn(after) }])
}

/** For every operation that can change what visitors pay for one product. */
export const needsApprovalForDrop = {
  when: 'a price of a product that is or was on the shop falls by more than half, also in several steps',
  check: async (ctx: ReviewContext, entries: AuditEntry[]) => (await Promise.all(entries.map(entry => visibleDrops(ctx, entry)))).flat().length > 0,
}

/** The price before all of the agent's steps, which the last step alone would not show. */
export async function dropFacts(ctx: ReviewContext, _input: unknown, [entry]: AuditEntry[]): Promise<ReviewFacts> {
  const [row] = await ctx.db.select({ title: products.title }).from(products).where(eq(products.id, parseReference('P', entry!.target)!))
  const [largest] = (await visibleDrops(ctx, entry!)).sort((a, b) => a.price / a.was - b.price / b.was)
  return {
    summary: largest && [
      { name: 'variant', value: largest.ref },
      { name: 'price-was', value: largest.was, kind: 'money' },
      { name: 'price-next', value: largest.price, kind: 'money' },
    ],
    titles: row && { [entry!.target]: row.title },
  }
}
