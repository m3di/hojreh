import { count, eq } from 'drizzle-orm'
import { z } from 'zod'
import { referenceField, toReference } from '../../../shared/references'
import { mergeTranslated } from '../../../shared/translated'
import { categories, productCategories } from '../../db/schema'
import type { OperationContext, ReviewContext } from '../define'
import { defineOperation } from '../define'
import { OperationError } from '../errors'
import { noInput } from '../inputs'
import { requireMedia } from '../media/view'
import { revisionField, textFields, titleField } from './inputs'
import { oldSlugs, saveSlugs } from './slugs'
import { heightOf, loadTree, lockTree, MAX_DEPTH, pathTo, withDescendants } from './tree'
import type { CategoryNode, CategoryRow, CategoryTree } from './tree'

export function categoryView(row: CategoryRow) {
  return {
    ref: toReference('C', row.id),
    parent: row.parentId === null ? null : toReference('C', row.parentId),
    name: row.name,
    description: row.description,
    slug: row.slug,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    image: row.imageId === null ? null : toReference('M', row.imageId),
    visible: row.visible,
    position: row.position,
    revision: row.revision,
  }
}

export interface CategoryBranch {
  ref: string
  name: CategoryRow['name']
  slug: CategoryRow['slug']
  image: string | null
  visible: boolean
  /** Products directly in this category, whatever their status. */
  products: number
  children: CategoryBranch[]
}

export const listCategories = defineOperation({
  name: 'catalog.list-categories',
  description: 'The whole category tree in its display order, with hidden ones and the number of products directly in each.',
  kind: 'read',
  input: noInput,
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx) {
    const { roots } = await loadTree(ctx)
    const counts = await ctx.db.select({ id: productCategories.categoryId, products: count() })
      .from(productCategories).groupBy(productCategories.categoryId)
    const byId = new Map(counts.map(row => [row.id, row.products]))
    const branch = ({ row, children }: CategoryNode): CategoryBranch => ({
      ref: toReference('C', row.id),
      name: row.name,
      slug: row.slug,
      image: row.imageId === null ? null : toReference('M', row.imageId),
      visible: row.visible,
      products: byId.get(row.id) ?? 0,
      children: children.map(branch),
    })
    return { categories: roots.map(branch), maxDepth: MAX_DEPTH }
  },
})

export const getCategory = defineOperation({
  name: 'catalog.get-category',
  description: 'One category with all its texts, its place in the tree and the old addresses that redirect to it.',
  kind: 'read',
  input: z.strictObject({ category: referenceField('C') }),
  permission: 'catalog.read',
  risk: 'direct',
  async run(ctx, { category }) {
    const node = (await loadTree(ctx)).require(category)
    return {
      ...categoryView(node.row),
      path: pathTo(node).map(({ row }) => ({ ref: toReference('C', row.id), name: row.name })),
      oldSlugs: await oldSlugs(ctx, 'category', category, node.row.slug),
    }
  },
})

const fields = {
  ...textFields,
  image: referenceField('M', 'An image from media.list; null removes it').nullable().optional(),
  visible: z.boolean().optional().describe('A hidden category also hides everything below it. Its products stay reachable'),
}

const positionField = z.int().min(0).max(1000).optional()
  .describe('Place among the categories with the same parent, starting at 0. The end when left out')

const tooDeep = (parent: CategoryNode, levels: number) => new OperationError(
  'invalid_input',
  `Categories nest at most ${MAX_DEPTH} levels. ${toReference('C', parent.row.id)} is on level ${parent.depth}`
  + (levels > 1 ? ` and the moved category has ${levels} levels itself.` : '.')
  + ' Use a higher parent. Colour, material and price are filters, not categories.',
  { reason: 'too_deep', maxDepth: MAX_DEPTH },
)

/** Gives a category its place and renumbers its siblings, touching only rows whose number changes. */
async function place(ctx: OperationContext, id: number, siblings: CategoryNode[], position = siblings.length) {
  const order = siblings.map(node => ({ id: node.row.id, was: node.row.position }))
  order.splice(position, 0, { id, was: -1 })
  for (const [index, item] of order.entries()) {
    if (item.was !== index) await ctx.db.update(categories).set({ position: index }).where(eq(categories.id, item.id))
  }
  return order.findIndex(item => item.id === id)
}

const newCategory = z.strictObject({
  name: titleField('Name of the category'),
  parent: referenceField('C', 'Category to put it under. At the top when left out').nullable().optional(),
  position: positionField,
  ...fields,
})

export const createCategory = defineOperation({
  name: 'catalog.create-category',
  description: `Adds a category at the top or below another one, at most ${MAX_DEPTH} levels deep. Visible at once unless visible is false.`,
  kind: 'write',
  input: newCategory,
  permission: 'catalog.write',
  risk: 'direct',
  run: insertCategory,
})

export async function insertCategory(ctx: OperationContext, input: z.output<typeof newCategory>) {
  await lockTree(ctx)
  const tree = await loadTree(ctx)
  const parent = input.parent ? tree.require(input.parent) : null
  if (parent && parent.depth >= MAX_DEPTH) throw tooDeep(parent, 1)
  const name = mergeTranslated({}, input.name)
  requireName(name)
  await requireMedia(ctx, [input.image], 'image')
  const [created] = await ctx.db.insert(categories).values({
    name,
    parentId: parent?.row.id ?? null,
    position: -1,
    visible: input.visible,
    description: mergeTranslated({}, input.description),
    seoTitle: mergeTranslated({}, input.seoTitle),
    seoDescription: mergeTranslated({}, input.seoDescription),
    imageId: input.image,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  }).returning()
  const { id } = created!
  const slug = await saveSlugs(ctx, { kind: 'category', id, current: {}, patch: input.slug, title: name })
  await ctx.db.update(categories).set({ slug }).where(eq(categories.id, id))
  const position = await place(ctx, id, parent ? parent.children : tree.roots, input.position)
  const view = categoryView({ ...created!, slug, position })
  ctx.audit({ target: view.ref, after: view })
  return view
}

function requireName(name: CategoryRow['name']) {
  if (!Object.keys(name).length) throw new OperationError('invalid_input', 'A category needs a name in at least one language.')
}

export function checkRevision(ref: string, expected: number | undefined, revision: number) {
  if (expected === undefined || expected === revision) return
  throw new OperationError('conflict', `${ref} was changed in the meantime. Read it again and repeat the change.`, {
    reason: 'stale_revision', expectedRevision: expected, revision,
  })
}

export const updateCategory = defineOperation({
  name: 'catalog.update-category',
  description: 'Changes the texts, address, image or visibility of a category. Send only what changes. To move it, use catalog.move-category.',
  kind: 'write',
  input: z.strictObject({
    category: referenceField('C'),
    expectedRevision: revisionField,
    name: titleField('Name of the category').optional(),
    ...fields,
  }),
  permission: 'catalog.write',
  risk: 'direct',
  async run(ctx, { category: id, expectedRevision, ...patch }) {
    await lockTree(ctx)
    const { row } = (await loadTree(ctx)).require(id)
    const ref = toReference('C', id)
    checkRevision(ref, expectedRevision, row.revision)
    const name = mergeTranslated(row.name, patch.name)
    requireName(name)
    await requireMedia(ctx, [patch.image], 'image')
    const [after] = await ctx.db.update(categories).set({
      name,
      description: mergeTranslated(row.description, patch.description),
      seoTitle: mergeTranslated(row.seoTitle, patch.seoTitle),
      seoDescription: mergeTranslated(row.seoDescription, patch.seoDescription),
      slug: await saveSlugs(ctx, { kind: 'category', id, current: row.slug, patch: patch.slug, title: name }),
      imageId: patch.image === undefined ? row.imageId : patch.image,
      visible: patch.visible,
      revision: row.revision + 1,
      updatedAt: ctx.now,
    }).where(eq(categories.id, id)).returning()
    ctx.audit({ target: ref, before: categoryView(row), after: categoryView(after!) })
    return categoryView(after!)
  },
})

export const moveCategory = defineOperation({
  name: 'catalog.move-category',
  description: 'Moves a category, with everything below it, under another parent or to another place among its siblings.',
  kind: 'write',
  input: z.strictObject({
    category: referenceField('C'),
    parent: referenceField('C', 'New parent; null moves it to the top; left out, it keeps its parent').nullable().optional(),
    position: positionField,
  }),
  permission: 'catalog.write',
  risk: 'direct',
  async run(ctx, { category: id, parent: parentId, position }) {
    await lockTree(ctx)
    const tree: CategoryTree = await loadTree(ctx)
    const node = tree.require(id)
    const parent = parentId === undefined ? node.parent : parentId === null ? null : tree.require(parentId)
    if (parent && withDescendants(node).includes(parent)) {
      throw new OperationError('invalid_input', 'A category cannot be moved into itself or into a category below it.', { reason: 'cycle' })
    }
    const levels = heightOf(node)
    if (parent && parent.depth + levels > MAX_DEPTH) throw tooDeep(parent, levels)

    const others = (list: CategoryNode[]) => list.filter(item => item !== node)
    await ctx.db.update(categories)
      .set({ parentId: parent?.row.id ?? null, revision: node.row.revision + 1, updatedAt: ctx.now }).where(eq(categories.id, id))
    const newPosition = await place(ctx, id, others(parent ? parent.children : tree.roots), position)
    const where = (parentRow: number | null, place: number) => ({ parent: parentRow && toReference('C', parentRow), position: place })
    const after = where(parent?.row.id ?? null, newPosition)
    ctx.audit({ target: toReference('C', id), before: where(node.row.parentId, node.row.position), after })
    return { ref: toReference('C', id), ...after }
  },
})

async function requireDeletable(ctx: ReviewContext, id: number): Promise<CategoryNode> {
  await lockTree(ctx)
  const node = (await loadTree(ctx)).require(id)
  const ref = toReference('C', id)
  if (node.children.length) {
    const children = node.children.map(child => toReference('C', child.row.id))
    throw new OperationError('conflict', `${ref} has subcategories: ${children.join(', ')}. Move or delete them first.`, {
      reason: 'has_subcategories', children,
    })
  }
  return node
}

async function productsIn(ctx: ReviewContext, id: number): Promise<string[]> {
  const links = await ctx.db.select({ id: productCategories.productId }).from(productCategories)
    .where(eq(productCategories.categoryId, id)).orderBy(productCategories.productId)
  return links.map(link => toReference('P', link.id))
}

export const deleteCategory = defineOperation({
  name: 'catalog.delete-category',
  description: 'Deletes a category for good, with its address and redirects. Its products stay. Refused while it has subcategories. '
    + 'To take it off the shop without deleting, set visible to false.',
  kind: 'write',
  input: z.strictObject({ category: referenceField('C') }),
  permission: 'catalog.write',
  risk: 'approval',
  async facts(ctx, { category }) {
    return { titles: { [toReference('C', category)]: (await loadTree(ctx)).require(category).row.name } }
  },
  async review(ctx, { category }) {
    const node = await requireDeletable(ctx, category)
    return [{ target: toReference('C', category), before: { ...categoryView(node.row), products: await productsIn(ctx, category) } }]
  },
  async run(ctx, { category: id }) {
    const node = await requireDeletable(ctx, id)
    const ref = toReference('C', id)
    const products = await productsIn(ctx, id)
    await ctx.db.delete(productCategories).where(eq(productCategories.categoryId, id))
    await ctx.db.delete(categories).where(eq(categories.id, id))
    ctx.audit({ target: ref, before: { ...categoryView(node.row), products } })
    return { deleted: ref, productsRemovedFromIt: products.length }
  },
})

export const categoryOperations = [
  listCategories, getCategory, createCategory, updateCategory, moveCategory, deleteCategory,
] as const
