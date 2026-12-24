import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { LANGUAGE_CODES } from '../../../shared/languages'
import type { Language } from '../../../shared/languages'
import { parseReference, referenceField, toReference } from '../../../shared/references'
import { settingsDocument } from '../../../shared/settings'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import { productCategories, productMedia, products, settings } from '../../db/schema'
import type { OperationContext } from '../define'
import { defineOperation } from '../define'
import { readDocumentRow } from '../document-row'
import { OperationError } from '../errors'
import { loadMedia, publicMedia } from '../media/view'
import type { PublicImage } from '../media/view'
import { slugInput } from './inputs'
import {
  bestAvailability, cardsById, filterFields, listProductCards, loadFacets, money, offeredOptions, priceRange, publicVariants,
  scopeFromSearch, slugIn, slugsIn,
} from './listing'
import type { ProductCard, ProductList, Reader } from './listing'
import { findSlug } from './slugs'
import { availabilityOf } from './stock'
import { loadTree, pathTo, withDescendants } from './tree'
import type { CategoryNode, CategoryTree } from './tree'

const languageField = z.enum(LANGUAGE_CODES).describe('Language of the page')

/** Refuses a language that the shop has turned off, as its pages do not exist. Without one it is the default. */
export async function readerFor(ctx: OperationContext, wanted?: Language): Promise<Reader> {
  const { doc: { languages } } = await readDocumentRow(ctx, settings, settingsDocument)
  const language = wanted ?? languages.default
  if (!languages.enabled.includes(language)) throw new OperationError('not_found', 'The shop is not available in this language.')
  return { language, fallback: languages.default, enabled: languages.enabled }
}

const texts = (reader: Reader) => (value: Translated) => pickTranslation(value, reader.language, reader.fallback)

const pageNotFound = () => new OperationError('not_found', 'There is no such page.')

export interface PublicCategory {
  ref: string
  name: string
  slug: string
  image: PublicImage | null
  children: PublicCategory[]
}

type Pictures = ReturnType<typeof publicMedia>

function publicCategory(node: CategoryNode, reader: Reader, pictures: Pictures): PublicCategory {
  return {
    ref: toReference('C', node.row.id),
    name: texts(reader)(node.row.name),
    slug: slugIn(node.row.slug, reader),
    image: pictures.image(node.row.imageId),
    children: node.children.filter(child => child.shown).map(child => publicCategory(child, reader, pictures)),
  }
}

const crumb = (reader: Reader) => ({ row }: CategoryNode) => ({
  ref: toReference('C', row.id), name: texts(reader)(row.name), slug: slugIn(row.slug, reader),
})

export const getPublicCategories = defineOperation({
  name: 'storefront.get-categories',
  description: 'The tree of visible categories in display order, for menus and tiles.',
  kind: 'read',
  input: z.strictObject({ language: languageField }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language }) {
    const reader = await readerFor(ctx, language)
    const { roots } = await loadTree(ctx)
    const shown = roots.filter(node => node.shown)
    const images = await loadMedia(ctx, shown.flatMap(withDescendants).map(node => node.row.imageId))
    const pictures = publicMedia(images, language, reader.fallback)
    return { categories: shown.map(node => publicCategory(node, reader, pictures)) }
  },
})

export interface MenuItem {
  ref: string
  name: string
  slug: string
  /** Address of a small picture. */
  thumb: string | null
  /** What its crop keeps in view. */
  focus?: PublicImage['focus']
  children: MenuItem[]
}

/** Loaded with every page, so it holds only what a menu shows. */
export const getMenu = defineOperation({
  name: 'storefront.get-menu',
  description: 'Names and addresses of the visible categories, for the header, the menu and the footer.',
  kind: 'read',
  input: z.strictObject({ language: languageField }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language }) {
    const reader = await readerFor(ctx, language)
    const roots = (await loadTree(ctx)).roots.filter(node => node.shown)
    const pictures = publicMedia(await loadMedia(ctx, roots.map(node => node.row.imageId)), language, reader.fallback)
    const item = (node: CategoryNode): MenuItem => {
      const image = node.parent ? null : pictures.image(node.row.imageId)
      return {
        ...crumb(reader)(node),
        thumb: image?.sources[0]?.url ?? null,
        ...image?.focus && { focus: image.focus },
        children: node.children.filter(child => child.shown).map(item),
      }
    }
    return { categories: roots.map(item) }
  },
})

export const getPublicCategory = defineOperation({
  name: 'storefront.get-category',
  description: 'A category page by its address: texts, path, subcategories, filters and one page of products, also from '
    + 'subcategories. An old address gives the one to redirect to.',
  kind: 'read',
  input: z.strictObject({ language: languageField, slug: slugInput, ...filterFields }),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language, slug, ...filters }) {
    const reader = await readerFor(ctx, language)
    const id = await findSlug(ctx, 'category', slug.normal)
    const node = id === null ? undefined : (await loadTree(ctx)).get(id)
    if (!node?.shown) throw pageNotFound()
    const { row } = node
    const current = slugIn(row.slug, reader)
    if (current !== slug.written) return { type: 'redirect' as const, slug: current }

    const below = withDescendants(node).filter(item => item.shown)
    const scope = { categoryIds: below.map(item => item.row.id) }
    const list = await listProductCards(ctx, scope, filters, reader)
    const pictures = publicMedia(await loadMedia(ctx, below.map(item => item.row.imageId)), language, reader.fallback)
    const text = texts(reader)
    return {
      type: 'category' as const,
      category: {
        ...publicCategory(node, reader, pictures),
        description: text(row.description),
        seo: { title: text(row.seoTitle) || text(row.name), description: text(row.seoDescription) },
        slugs: slugsIn(row.slug, reader),
        path: pathTo(node).map(crumb(reader)),
      },
      facets: await loadFacets(ctx, scope, reader),
      list,
    }
  },
})

export const listPublicProducts = defineOperation({
  name: 'storefront.list-products',
  description: 'Products on the shop: all, from a category and below it, found by a search, or exactly the ones named. '
    + 'Search treats Persian and Arabic letters and digits, and half-spaces, as equal.',
  kind: 'read',
  input: z.strictObject({
    language: languageField,
    category: referenceField('C').optional(),
    query: z.string().trim().max(200).optional().describe('What the visitor typed'),
    products: z.array(referenceField('P')).max(60).optional()
      .describe('Exactly these, in this order. Ones that visitors may not see are left out. Not together with anything else'),
    withFacets: z.boolean().default(false).describe('Also return what the list can be filtered by. Only needed for the first page'),
    ...filterFields,
  }).refine(value => !value.products || (!value.category && !value.query), 'Send products alone, without category or query'),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language, category, query, products: chosen, withFacets, ...filters }) {
    const reader = await readerFor(ctx, language)
    const empty: ProductList = { products: [], total: 0, next: null }
    const facets = { price: null, options: [] }
    if (chosen) {
      const cards = await cardsById(ctx, chosen, reader)
      return { list: { products: cards, total: cards.length, next: null }, facets: null }
    }
    const scope = query === undefined ? {} : scopeFromSearch(query)
    if (!scope) return { list: empty, facets: withFacets ? facets : null }
    if (category) {
      const node = (await loadTree(ctx)).get(category)
      if (!node?.shown) throw new OperationError('not_found', 'There is no such category.')
      scope.categoryIds = withDescendants(node).filter(item => item.shown).map(item => item.row.id)
    }
    return {
      list: await listProductCards(ctx, scope, filters, reader),
      facets: withFacets ? await loadFacets(ctx, scope, reader) : null,
    }
  },
})

/** Everything a visitor may know about a product. The caller has checked that it is active. */
export async function productDetails(ctx: OperationContext, reader: Reader, row: typeof products.$inferSelect, tree: CategoryTree) {
  const own = (await publicVariants(ctx, [row.id])).get(row.id) ?? []
  const items = await ctx.db.select({ id: productMedia.mediaId }).from(productMedia)
    .where(eq(productMedia.productId, row.id)).orderBy(asc(productMedia.position))
  const links = await ctx.db.select({ id: productCategories.categoryId }).from(productCategories)
    .where(eq(productCategories.productId, row.id)).orderBy(asc(productCategories.position))
  const nodes = links.map(link => tree.get(link.id)).filter(node => node?.shown) as CategoryNode[]
  const pictures = publicMedia(
    await loadMedia(ctx, [...items.map(item => item.id), ...own.map(variant => variant.imageId)]), reader.language, reader.fallback)
  const text = texts(reader)
  return {
    ref: toReference('P', row.id),
    title: text(row.title),
    shortText: text(row.shortText),
    description: text(row.description),
    slug: slugIn(row.slug, reader),
    slugs: slugsIn(row.slug, reader),
    seo: { title: text(row.seoTitle) || text(row.title), description: text(row.seoDescription) || text(row.shortText) },
    /** Null when no variant is on sale. The page stays, but lists leave the product out. */
    price: priceRange(own.map(variant => variant.price)),
    availability: bestAvailability(own),
    media: items.flatMap(item => pictures.item(item.id) ?? []),
    options: offeredOptions(row.options, own).map(option => ({
      key: option.key,
      name: text(option.name),
      values: option.values.map(value => ({ key: value.key, label: text(value.label), swatch: value.swatch ?? null })),
    })),
    variants: own.map(variant => ({
      ref: toReference('V', variant.id),
      sku: variant.sku,
      options: variant.options,
      price: money(variant.price),
      compareAtPrice: variant.compareAtPrice === null ? null : money(variant.compareAtPrice),
      availability: availabilityOf(variant.sellable),
      image: pictures.image(variant.imageId),
    })),
    specifications: row.specifications.map(item => ({ label: text(item.label), value: text(item.value) })),
    /** From the top down to the main category, for breadcrumbs. Empty when it is in no visible one. */
    path: nodes[0] ? pathTo(nodes[0]).map(crumb(reader)) : [],
    categories: nodes.map(crumb(reader)),
  }
}

const RELATED = 8

/** Others of the same category, filled up with those of the categories above it. The newest come first. */
async function relatedProducts(ctx: OperationContext, reader: Reader, details: Awaited<ReturnType<typeof productDetails>>, tree: CategoryTree) {
  const found = new Map<string, ProductCard>()
  for (const { ref } of details.path.toReversed()) {
    if (found.size >= RELATED) break
    const node = tree.get(parseReference('C', ref)!)
    if (!node) continue
    const categoryIds = withDescendants(node).filter(item => item.shown).map(item => item.row.id)
    const list = await listProductCards(ctx, { categoryIds }, { available: false, options: {}, limit: RELATED + 1 }, reader)
    for (const card of list.products) if (card.ref !== details.ref) found.set(card.ref, card)
  }
  return [...found.values()].slice(0, RELATED)
}

export const getPublicProduct = defineOperation({
  name: 'storefront.get-product',
  description: 'A product page by its address or reference. An old address gives the one to redirect to.',
  kind: 'read',
  input: z.strictObject({ language: languageField, slug: slugInput.optional(), product: referenceField('P').optional() })
    .refine(value => !value.slug !== !value.product, 'Send either slug or product'),
  permission: 'public',
  risk: 'direct',
  async run(ctx, { language, slug, product }) {
    const reader = await readerFor(ctx, language)
    const id = slug ? await findSlug(ctx, 'product', slug.normal) : product!
    const [row] = id === null ? [] : await ctx.db.select().from(products).where(eq(products.id, id))
    if (row?.status !== 'active') throw pageNotFound()
    const current = slugIn(row.slug, reader)
    if (slug && current !== slug.written) return { type: 'redirect' as const, slug: current }

    const tree = await loadTree(ctx)
    const details = await productDetails(ctx, reader, row, tree)
    return { type: 'product' as const, product: details, related: await relatedProducts(ctx, reader, details, tree) }
  },
})

export const catalogStorefrontOperations = [
  getMenu, getPublicCategories, getPublicCategory, listPublicProducts, getPublicProduct,
] as const
