import { sql } from 'drizzle-orm'
import { toReference } from '../../../shared/references'
import { categories } from '../../db/schema'
import type { OperationContext } from '../define'
import { OperationError } from '../errors'

export const MAX_DEPTH = 3

export type CategoryRow = typeof categories.$inferSelect

export interface CategoryNode {
  row: CategoryRow
  parent: CategoryNode | null
  children: CategoryNode[]
  /** 1 for a category at the top. */
  depth: number
  /** Shown to visitors: neither the category nor anything above it is hidden. */
  shown: boolean
}

export interface CategoryTree {
  roots: CategoryNode[]
  get(id: number): CategoryNode | undefined
  /** The node, or a `not_found` error that says how to find the right one. */
  require(id: number): CategoryNode
}

/**
 * Makes other changes to categories wait until this one is saved. Whether a move is allowed depends on more
 * than one row (depth, cycles, order), so locking single rows is not enough. Readers do not wait.
 */
export async function lockTree(ctx: OperationContext): Promise<void> {
  await ctx.db.execute(sql`lock table ${categories} in share row exclusive mode`)
}

/** All categories. A shop has dozens, rarely hundreds, so one query for all is the cheapest way to a tree. */
export async function loadTree(ctx: OperationContext): Promise<CategoryTree> {
  const rows = await ctx.db.select().from(categories).orderBy(categories.position, categories.id)
  const nodes = new Map<number, CategoryNode>(rows.map(row => [row.id, { row, parent: null, children: [], depth: 0, shown: false }]))
  const roots: CategoryNode[] = []
  for (const node of nodes.values()) {
    node.parent = node.row.parentId === null ? null : nodes.get(node.row.parentId)!
    const siblings = node.parent ? node.parent.children : roots
    siblings.push(node)
  }
  const settle = (node: CategoryNode, depth: number, shown: boolean) => {
    node.depth = depth
    node.shown = shown && node.row.visible
    node.children.forEach(child => settle(child, depth + 1, node.shown))
  }
  roots.forEach(node => settle(node, 1, true))
  return {
    roots,
    get: id => nodes.get(id),
    require(id) {
      const node = nodes.get(id)
      if (!node) throw notFound([id])
      return node
    },
  }
}

export function notFound(ids: number[]) {
  const missing = ids.map(id => toReference('C', id))
  return new OperationError('not_found', `There is no category ${missing.join(', ')}. catalog.list-categories shows what exists.`, { missing })
}

/** The node and everything below it. */
export function withDescendants(node: CategoryNode): CategoryNode[] {
  return [node, ...node.children.flatMap(withDescendants)]
}

/** From the top down to the node itself. */
export function pathTo(node: CategoryNode): CategoryNode[] {
  return node.parent ? [...pathTo(node.parent), node] : [node]
}

/** Levels in the subtree that starts here: 1 for a category without subcategories. */
export function heightOf(node: CategoryNode): number {
  return 1 + Math.max(0, ...node.children.map(heightOf))
}
