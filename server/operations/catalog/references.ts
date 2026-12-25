import { inArray } from 'drizzle-orm'
import { toReference } from '../../../shared/references'
import { categories, pages, products } from '../../db/schema'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'

type Prefix = 'P' | 'C' | 'T'

/** Products, categories or pages named inside a document: every text that is exactly a reference, like `"P-12"`. */
function namedIn(prefix: Prefix, value: unknown): number[] {
  if (typeof value === 'string') return new RegExp(`^${prefix}-[1-9]\\d{0,8}$`).test(value) ? [Number(value.slice(2))] : []
  if (typeof value !== 'object' || value === null) return []
  return [...new Set(Object.values(value).flatMap(inner => namedIn(prefix, inner)))]
}

/**
 * Refuses a change to a document that newly names a product, category or page that does not exist, which is a typing
 * mistake. What was already named may be gone: the shop then leaves it out. Drafts and hidden ones are accepted.
 */
export async function requireCatalogReferences(ctx: OperationContext, before: unknown, after: unknown): Promise<void> {
  const added = (prefix: Prefix) => {
    const known = new Set(namedIn(prefix, before))
    return namedIn(prefix, after).filter(id => !known.has(id))
  }
  const [productIds, categoryIds, pageIds] = [added('P'), added('C'), added('T')]
  const foundProducts = productIds.length ? await ctx.db.select({ id: products.id }).from(products).where(inArray(products.id, productIds)) : []
  const foundCategories = categoryIds.length ? await ctx.db.select({ id: categories.id }).from(categories).where(inArray(categories.id, categoryIds)) : []
  const foundPages = pageIds.length ? await ctx.db.select({ id: pages.id }).from(pages).where(inArray(pages.id, pageIds)) : []
  const missing = [
    ...productIds.filter(id => !foundProducts.some(row => row.id === id)).map(id => toReference('P', id)),
    ...categoryIds.filter(id => !foundCategories.some(row => row.id === id)).map(id => toReference('C', id)),
    ...pageIds.filter(id => !foundPages.some(row => row.id === id)).map(id => toReference('T', id)),
  ]
  if (missing.length) {
    throw new OperationError('not_found', `There is no ${missing.join(', ')}. catalog.list-products, catalog.list-categories and pages.list show what exists.`, { missing })
  }
}
