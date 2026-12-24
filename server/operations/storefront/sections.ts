import { and, eq } from 'drizzle-orm'
import { sections as definitions } from '../../../app/sections'
import { categoryPath, productsPath } from '../../../shared/paths'
import type { Money } from '../../../shared/money'
import { parseReference } from '../../../shared/references'
import { pickTranslation } from '../../../shared/translated'
import type { Translated } from '../../../shared/translated'
import type { SectionInstance } from '../../../shared/theme/schema'
import { products } from '../../db/schema'
import { cardsById, listProductCards, slugIn } from '../catalog/listing'
import type { ProductCard, Reader } from '../catalog/listing'
import { productDetails } from '../catalog/storefront'
import { loadTree, withDescendants } from '../catalog/tree'
import type { CategoryTree } from '../catalog/tree'
import type { OperationContext } from '../define'
import { loadMedia, mediaNamedIn, publicMedia } from '../media/view'
import type { PublicImage, PublicMedia } from '../media/view'
import { lookUpLinks } from './links'

/** What the sections of one page share while their references are looked up. */
interface Page {
  ctx: OperationContext
  reader: Reader
  tree: CategoryTree
  media: (reference: string | null) => PublicMedia | null
  /** The address behind a `link` setting, or null when it leads to something visitors may not see. */
  href: (link: string | null) => string | null
}

type Type = SectionInstance['type']
type Settings<Name extends Type> = Extract<SectionInstance, { type: Name }>['settings']
/** The settings that a section's definition lists as `shown`. */
type ShownSettings<Name extends Type> = Pick<Settings<Name>, Extract<typeof definitions[number], { type: Name }>['shown'][number] & keyof Settings<Name>>

const idIn = (prefix: 'P' | 'C', reference: string | null) => reference === null ? null : parseReference(prefix, reference)

const image = (item: PublicMedia | null): PublicImage | null => item?.kind === 'image' ? item : null

/** Buttons that lead somewhere and say so. */
const buttonsOf = (page: Page, buttons: { label: Translated, link: string }[]) => buttons.flatMap(({ label, link }) => {
  const href = page.href(link)
  const text = pickTranslation(label, page.reader.language, page.reader.fallback)
  return href && text ? [{ label: text, href }] : []
})

const hasText = (...values: Translated[]) => values.some(value => Object.values(value).some(Boolean))

/**
 * What each type of section shows besides its settings: the products, categories and media that its settings name,
 * as visitors may see them. Whatever is deleted, hidden or a draft is left out. Null when nothing is left to show.
 */
const resolvers = {
  'hero': async (settings: Settings<'hero'>, page: Page) => ({
    buttons: buttonsOf(page, settings.buttons),
    media: settings.media.flatMap(({ media, shape, link }) => {
      const item = page.media(media)
      return item ? [{ item, shape, href: page.href(link) }] : []
    }),
  }),

  'banner': async (settings: Settings<'banner'>, page: Page) => {
    const data = { buttons: buttonsOf(page, settings.buttons), image: image(page.media(settings.image)) }
    return data.buttons.length || data.image || hasText(settings.heading, settings.text) ? data : null
  },

  'rich-text': async (settings: Settings<'rich-text'>) => hasText(settings.heading, settings.body) ? {} : null,

  'trust-badges': async ({ items }: Settings<'trust-badges'>) => items.some(item => hasText(item.title, item.text)) ? {} : null,

  'questions': async ({ questions }: Settings<'questions'>) => questions.some(item => hasText(item.title) && hasText(item.body)) ? {} : null,

  'video-strip': async (settings: Settings<'video-strip'>, page: Page) => {
    const cards = await cardsById(page.ctx, settings.videos.flatMap(({ product }) => idIn('P', product) ?? []), page.reader)
    const videos = settings.videos.flatMap(({ video, product, caption }) => {
      const item = page.media(video)
      const card = cards.find(({ ref }) => ref === product)
      return item?.kind === 'video'
        ? [{ video: item, caption, product: card ? { title: card.title, slug: card.slug, price: card.price, availability: card.availability } : null }]
        : []
    })
    return videos.length ? { videos } : null
  },

  'category-tiles': async (settings: Settings<'category-tiles'>, page: Page) => {
    const nodes = (settings.categories.length ? settings.categories.map(ref => page.tree.get(idIn('C', ref)!)) : page.tree.roots)
      .flatMap(node => node?.shown ? [node] : [])
    const pictures = publicMedia(await loadMedia(page.ctx, nodes.map(node => node.row.imageId)), page.reader.language, page.reader.fallback)
    const tiles = nodes.map(({ row }) => ({
      name: pickTranslation(row.name, page.reader.language, page.reader.fallback),
      slug: slugIn(row.slug, page.reader),
      image: pictures.image(row.imageId),
      icon: row.imageId === null ? settings.icons.find(item => idIn('C', item.category) === row.id)?.icon ?? null : null,
    }))
    return tiles.length ? { tiles } : null
  },

  'product-row': async ({ source, category, products: chosen, count, showAllLink }: Settings<'product-row'>, page: Page) => {
    const newest = async (categoryIds?: number[]) =>
      (await listProductCards(page.ctx, { categoryIds }, { available: false, options: {}, limit: count }, page.reader)).products
    let cards: ProductCard[] = []
    let href = productsPath(page.reader.language)
    if (source === 'newest') cards = await newest()
    if (source === 'chosen') cards = (await cardsById(page.ctx, chosen.map(ref => idIn('P', ref)!), page.reader)).slice(0, count)
    if (source === 'category') {
      const node = page.tree.get(idIn('C', category) ?? 0)
      if (!node?.shown) return null
      cards = await newest(withDescendants(node).filter(item => item.shown).map(item => item.row.id))
      href = categoryPath(page.reader.language, slugIn(node.row.slug, page.reader))
    }
    return cards.length ? { products: cards, href: showAllLink ? page.href(showAllLink) : href } : null
  },

  'product-spotlight': async (settings: Settings<'product-spotlight'>, page: Page) => {
    const id = idIn('P', settings.product)
    const [row] = id === null
      ? []
      : await page.ctx.db.select().from(products).where(and(eq(products.id, id), eq(products.status, 'active')))
    if (!row) return null
    const product = await productDetails(page.ctx, page.reader, row, page.tree)
    if (!product.price) return null
    // One choice per value: its first variant that can be bought, or else its first one with a photo.
    const choicesOf = (option: typeof product.options[number]) => option.values.flatMap(({ key, label, swatch }) => {
      const own = product.variants.filter(variant => variant.options[option.key] === key && variant.image)
      const variant = own.find(item => item.availability !== 'out') ?? own[0]
      return variant ? [{ key, label, swatch, image: variant.image!, price: variant.price as Money | null, compareAtPrice: variant.compareAtPrice, availability: variant.availability }] : []
    })
    const switches = product.options.filter(option => settings.option === null || option.key === settings.option)
      .map(option => ({ name: option.name, choices: choicesOf(option) }))
      .find(({ choices }) => new Set(choices.map(choice => choice.image.ref)).size > 1)
    const looks = settings.looks.flatMap((look, index) => {
      const photo = image(page.media(look.image))
      const label = pickTranslation(look.label, page.reader.language, page.reader.fallback)
      // They are no variants, so the price is that of the product.
      return photo && label ? [{ key: `look-${index}`, label, swatch: look.color, image: photo, price: null, compareAtPrice: null, availability: product.availability }] : []
    })
    return {
      product: { title: product.title, shortText: product.shortText, slug: product.slug, price: product.price, availability: product.availability },
      image: looks[0]?.image ?? product.media.map(image).find(Boolean) ?? null,
      optionName: looks.length ? '' : switches?.name ?? '',
      choices: looks.length > 1 ? looks : looks.length ? [] : switches?.choices ?? [],
    }
  },
} satisfies { [Name in Type]: (settings: Settings<Name>, page: Page) => Promise<object | null> }

export type SectionSettings<Name extends Type> = ShownSettings<Name>

export type SectionData<Name extends Type> = NonNullable<Awaited<ReturnType<typeof resolvers[Name]>>>

/** A section ready to render. `data` is null when there is nothing to show, which only a preview says. */
export type PageSection = { [Name in Type]: { id: string, type: Name, settings: ShownSettings<Name>, data: SectionData<Name> | null } }[Type]

const SHOWN = new Map<string, readonly string[]>(definitions.map(({ type, shown }) => [type, shown]))

/** Only what the definition allows leaves the server: the other settings name things that may be unpublished. */
const shownSettings = (type: Type, settings: object) => {
  const shown = SHOWN.get(type) ?? []
  return Object.fromEntries(Object.entries(settings).filter(([name]) => shown.includes(name)))
}

/** Looks up everything that the visible sections among these name. */
export async function resolveSections(ctx: OperationContext, reader: Reader, all: SectionInstance[], options: { keepEmpty: boolean }): Promise<PageSection[]> {
  const sections = all.filter(section => !section.hidden)
  if (!sections.length) return []
  const tree = await loadTree(ctx)
  const media = publicMedia(await loadMedia(ctx, mediaNamedIn(sections)), reader.language, reader.fallback)
  const links = await lookUpLinks(ctx, sections.flatMap(({ type, settings }) => type === 'hero' || type === 'banner'
    ? [...settings.buttons.map(button => button.link), ...type === 'hero' ? settings.media.map(item => item.link) : []]
    : type === 'product-row' ? [settings.showAllLink] : []), tree)
  const shared: Page = {
    ctx,
    reader,
    tree,
    media: (reference) => {
      const id = reference === null ? null : parseReference('M', reference)
      return id === null ? null : media.item(id)
    },
    href: link => links(link, reader)?.href ?? null,
  }
  const resolved: PageSection[] = []
  for (const { id, type, settings } of sections) {
    const resolve = resolvers[type] as (settings: unknown, page: Page) => Promise<object | null>
    const data = await resolve(settings, shared)
    if (data || options.keepEmpty) resolved.push({ id, type, settings: shownSettings(type, settings), data } as PageSection)
  }
  return resolved
}
