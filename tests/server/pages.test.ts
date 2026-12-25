import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { sections as definitions } from '../../app/sections'
import type { Database } from '../../server/db/client'
import { staff, themeVersions } from '../../server/db/schema'
import { VISITOR } from '../../server/operations/actor'
import { createCategory, updateCategory } from '../../server/operations/catalog/categories'
import { loadDemo } from '../../server/operations/catalog/demo'
import { createProduct, deleteProduct, listProducts, updateProduct } from '../../server/operations/catalog/products'
import { getMenu, getPublicCategory, getPublicProduct } from '../../server/operations/catalog/storefront'
import type { RunOperation } from '../../server/operations/runner'
import { createPage, deletePage, listPages, publishPage, unpublishPage, updatePage } from '../../server/operations/content'
import { getMedia, updateMedia } from '../../server/operations/media'
import { getPage, getProductNotes, getShop } from '../../server/operations/storefront'
import { getContentPage } from '../../server/operations/storefront/pages'
import { getSitemap } from '../../server/operations/storefront/sitemap'
import { getThemeDraft, updateThemeDraft } from '../../server/operations/theme'
import { applyPreset } from '../../server/operations/theme/presets'
import { addSection, setLinks, updateSection } from '../../server/operations/theme/draft'
import { createPreview, getPreviewPage, getPreviewProductNotes } from '../../server/operations/theme/preview'
import { sitemapIndex, sitemapXml } from '../../server/sitemap'
import { link, LINK_PATTERN } from '../../shared/theme/parts'
import { PRESET_IDS, THEME_PRESETS } from '../../shared/theme/presets'
import { themeSchema } from '../../shared/theme/schema'
import { EDITOR, MANAGER, mcpActor, testDatabase } from '../support/database'

vi.mock('../../server/runtime', async () => (await import('../support/uploads')).runtime)

let pool: pg.Pool
let db: Database
let run: RunOperation
let version = 0

beforeAll(async () => {
  ({ pool, db, run } = await testDatabase())
  await run(loadDemo, {}, MANAGER)
  // Many photos, which takes long while other tests run too.
}, 60_000)
afterAll(() => pool.end())

const productNamed = async (en: string) => (await run(listProducts, {}, EDITOR)).products.find(item => item.title.en === en)!
const home = (language: 'fa' | 'en' = 'en') => run(getPage, { page: 'home', language }, VISITOR)
const editHome = (sections: object[]) => run(updateThemeDraft, { patch: { composition: { home: { sections } } } }, EDITOR)
/** Puts sections live as they are, like a version from before a product was deleted. */
const live = (sections: object[], variants: object = {}) =>
  db.insert(themeVersions).values({ version: ++version, doc: themeSchema.parse({ variants, composition: { home: { sections } } }) })
const everySitemapPath = async () => {
  const { parts } = await run(getSitemap, {}, VISITOR)
  const read = await Promise.all(Array.from({ length: parts }, (_, part) => run(getSitemap, { part }, VISITOR)))
  return read.flatMap(item => item.entries)
}

describe('sections', () => {
  it('render from their samples, in both languages, and say nothing about stock', async () => {
    await live(definitions.map(({ type, sample }, index) => ({ id: `s-${index}`, type, settings: sample })))
    for (const language of ['fa', 'en'] as const) {
      const { sections } = await home(language)
      // A video needs an upload and a spotlight a product, which no sample can name.
      expect(sections.map(section => section.type)).toEqual(expect.arrayContaining(['hero', 'banner', 'rich-text', 'questions', 'category-tiles', 'product-row']))
      expect(JSON.stringify(sections)).not.toMatch(/"stock"|"sellable"/)
    }
  })

  it('leave out what is deleted, hidden, a draft or never existed, and links to it', async () => {
    const [mug, lamp, bowl] = [await productNamed('Ceramic mug'), await productNamed('Table lamp'), await productNamed('Salad bowl')]
    const gone = 'M-9999'
    const sections = [
      { id: 'hero', type: 'hero', settings: { heading: { en: 'Hello' }, buttons: [{ label: { en: 'Mug' }, link: mug.ref }, { label: { en: 'Lamp' }, link: lamp.ref }, { label: { en: 'Gone' }, link: 'C-9999' }], media: [{ media: gone }] } },
      { id: 'row', type: 'product-row', settings: { source: 'chosen', products: [bowl.ref, 'P-9999', mug.ref, lamp.ref] } },
      { id: 'spot', type: 'product-spotlight', settings: { product: lamp.ref } },
      { id: 'no-category', type: 'product-row', settings: { source: 'category', category: 'C-9999' } },
      { id: 'tiles', type: 'category-tiles', settings: { categories: ['C-9999', 'C-5'] } },
      { id: 'films', type: 'video-strip', settings: { videos: [{ video: gone, product: mug.ref }] } },
      { id: 'away', type: 'rich-text', hidden: true, settings: { heading: { en: 'Not for visitors' } } },
    ]
    await live(sections)
    const before = (await home()).sections
    expect(before.map(section => section.id)).toEqual(['hero', 'row', 'spot', 'tiles'])

    await run(updateProduct, { product: lamp.ref, status: 'draft' }, EDITOR)
    await run(deleteProduct, { product: bowl.ref }, MANAGER)
    const after = (await home()).sections
    expect(after.map(section => section.id)).toEqual(['hero', 'row', 'tiles'])
    expect(after[0]).toMatchObject({ data: { buttons: [{ label: 'Mug', href: '/en/product/ceramic-mug' }], media: [] } })
    expect(after[1]).toMatchObject({ data: { products: [{ title: 'Ceramic mug' }] } })
    expect(JSON.stringify(after)).not.toMatch(/Table lamp|Salad bowl|Not for visitors/)
    await run(updateProduct, { product: lamp.ref, status: 'active' }, EDITOR)
  })

  it('refuse a new reference to nothing, but keep one that was there', async () => {
    const mug = await productNamed('Dinner plate')
    const row = (products: string[]) => [{ id: 'row', type: 'product-row', settings: { source: 'chosen', products } }]
    await expect(editHome(row(['P-9999']))).rejects.toMatchObject({ code: 'not_found' })
    await editHome(row([mug.ref]))
    await run(deleteProduct, { product: mug.ref }, MANAGER)
    await run(updateThemeDraft, { patch: { variants: { pageHead: 'band' } } }, EDITOR)
  })

  it('of a draft are seen only with a preview link, which marks what is empty', async () => {
    await editHome([{ id: 'secret', type: 'rich-text', settings: { heading: { en: 'Only in the draft' } } }, { id: 'empty', type: 'banner', settings: {} }])
    // A link belongs to a real person.
    const [row] = await db.insert(staff).values({ name: 'Editor', email: 'editor@example.com', role: 'editor', passwordHash: 'x' }).returning()
    const editor = { type: 'staff', staffId: row!.id, name: 'Editor', role: 'editor' } as const
    const token = new URL((await run(createPreview, { language: 'en' }, editor)).url).searchParams.get('preview')!
    const preview = await run(getPreviewPage, { token, page: 'home', language: 'en' }, VISITOR)
    expect(preview.sections).toMatchObject([{ id: 'secret', data: {} }, { id: 'empty', data: null }])
    expect(JSON.stringify([await home(), await run(getShop, {}, VISITOR)])).not.toContain('Only in the draft')
    await expect(run(getPreviewPage, { token: `${token}x`, page: 'home' }, VISITOR)).rejects.toThrow()
  })
})

it('opens the preview at a page of the shop\'s own, also before it is published', async () => {
  const page = await run(createPage, { title: { en: 'Sizes' } }, EDITOR)
  const [owner] = await db.select().from(staff)
  const editor = { type: 'staff', staffId: owner!.id, name: 'E', role: 'editor' } as const
  expect(new URL((await run(createPreview, { language: 'en', page: page.ref }, editor)).url).pathname).toBe('/en/page/sizes')
  // Without an address in this language the shop leads on from the other one.
  expect(new URL((await run(createPreview, { language: 'fa', page: page.ref }, editor)).url).pathname).toBe('/fa/page/sizes')
  await expect(run(createPreview, { page: 'T-999' }, editor)).rejects.toMatchObject({ code: 'not_found' })
})

it('keeps the old addresses of a page that was off the shop for a while', async () => {
  const page = await run(createPage, { title: { en: 'Care' }, slug: { en: 'care-old' } }, EDITOR)
  await run(publishPage, { page: page.ref }, MANAGER)
  await run(unpublishPage, { page: page.ref }, MANAGER)
  await run(updatePage, { page: page.ref, slug: { en: 'care-new' } }, EDITOR)
  await run(publishPage, { page: page.ref }, MANAGER)
  expect(await run(getContentPage, { language: 'en', slug: 'care-old' }, VISITOR)).toMatchObject({ type: 'redirect', slug: 'care-new', permanent: true })
})

it('does not let an old tab replace a section that changed since', async () => {
  const { reference, revision } = await run(addSection, { page: 'home', type: 'trust-badges', settings: {} }, EDITOR)
  const items = [{ icon: 'gift', title: { en: 'Gift wrap' } }]
  await run(updateSection, { reference, settings: { items }, expectedRevision: revision }, EDITOR)
  await expect(run(updateSection, { reference, settings: { items: [] }, expectedRevision: revision }, EDITOR)).rejects.toMatchObject({ details: { reason: 'stale_revision' } })
  // An agent that sends no revision works on what is there now.
  expect((await run(updateSection, { reference, settings: { layout: 'beside' } }, EDITOR)).section).toMatchObject({ settings: { layout: 'beside', items } })
})

it('allows only links that stay in the shop or are https', () => {
  for (const good of ['P-1', 'C-20', '/products?max=100', '/', 'https://example.com/a']) expect(good).toMatch(LINK_PATTERN)
  for (const bad of ['javascript:alert(1)', '//evil.example', '/\\evil.example', 'http://example.com', 'P-0', 'data:text/html,x', '/a b', 'https://shop.example@evil.example', 'https://a:b@evil.example/x']) expect(bad).not.toMatch(LINK_PATTERN)
  for (const good of ['https://maps.example/@35.7,51.4', '/products?by=a@b', '/page/می%E2%80%8Cخواهم']) expect(link.safeParse(good).success, good).toBe(true)
  for (const bad of ['https://shop.example/\u202Emoc', '/pro\u200Cducts', 'https://sho\u200Bp.example', 'https://a@b.example']) expect(link.safeParse(bad).success, bad).toBe(false)
})

describe('what leaves the server', () => {
  const secret = 'Secret launch'
  const seen = async (language: 'fa' | 'en' = 'en') => JSON.stringify([await home(language), await run(getShop, {}, VISITOR)])

  it('has nothing of unpublished products, categories and pages, whatever section names them', async () => {
    const product = await run(createProduct, { title: { en: secret }, status: 'draft', variants: [{ price: 1000, stock: 1 }] }, EDITOR)
    const category = await run(createCategory, { name: { en: secret }, visible: false }, EDITOR)
    const page = await run(createPage, { title: { en: secret } }, EDITOR)
    const good = await productNamed('Table lamp')
    const links = [product.ref, category.ref, page.ref, '/product/secret-launch', '/en/category/secret-launch?a=1', '/page/secret-launch', '/product/%zz']
    const buttons = links.map(link => ({ label: { en: secret, fa: secret }, link }))
    const settings: Record<string, object> = {
      'hero': { heading: { en: 'x' }, buttons: buttons.slice(0, 3), media: [{ media: 'M-1', link: product.ref }] },
      'banner': { heading: { en: 'x' }, buttons: buttons.slice(3) },
      'video-strip': { videos: [{ video: 'M-9999', product: product.ref, caption: { en: secret } }] },
      'rich-text': { body: { en: 'x' } },
      'questions': { questions: [{ title: { en: 'x' }, body: { en: 'x' } }] },
      'trust-badges': { items: [{ icon: 'gift', title: { en: 'x' } }] },
      'category-tiles': { categories: [category.ref, 'C-1'], icons: [{ category: category.ref, icon: 'cup' }] },
      'product-row': { source: 'chosen', category: category.ref, products: [product.ref, good.ref] },
      'product-spotlight': { product: good.ref, option: 'secret-launch' },
    }
    expect(Object.keys(settings).sort()).toEqual(definitions.map(item => item.type).sort())
    const list = definitions.map(({ type }) => ({ id: type, type, settings: settings[type]! }))
    await live(list, { headerLinks: buttons, footerLinks: buttons.map(({ link }) => ({ link })), footerColumns: [{ title: { en: 'x' }, links: buttons }] })
    for (const language of ['fa', 'en'] as const) {
      const text = await seen(language)
      expect(text).not.toMatch(/secret/i)
      for (const { ref } of [product, category, page]) expect(text).not.toContain(`"${ref}"`)
      expect(text).toContain('product-row')
    }
  })

  it('never includes a setting that names something, also in sections to come', () => {
    for (const { type, settings, shown } of definitions) {
      const shape = z.toJSONSchema(settings, { io: 'input' }).properties!
      for (const name of shown) expect(JSON.stringify(shape[name]), `${type}.${name}`).not.toMatch(/\^\[?[PCMTV]|\(\?:\[PCT\]/)
    }
    const hero = z.toJSONSchema(definitions.find(item => item.type === 'hero')!.settings, { io: 'input' }).properties!
    expect(JSON.stringify(hero.buttons)).toMatch(/\(\?:\[PCT\]/)
    expect(JSON.stringify(hero.media)).toMatch(/\^\[?[PCMTV]/)
  })
})

describe('links of the header and footer', () => {
  it('keep their order, take the name of what they lead to, and come and go with it', async () => {
    const about = await run(createPage, { title: { en: 'About us', fa: 'درباره‌ی ما' }, sections: [{ type: 'rich-text', settings: { body: { en: 'Hello' } } }] }, EDITOR)
    const lamp = await productNamed('Table lamp')
    const links = [{ link: 'https://example.com/a', label: { en: 'Elsewhere' } }, { link: about.ref }, { link: lamp.ref, label: { en: 'Our lamp' } }, { link: 'C-1' }, { link: '/search' }]
    const saved = await run(setLinks, { place: 'footer', links }, EDITOR)
    expect(saved.links.map(item => item.link)).toEqual(links.map(item => item.link))
    const { variants } = (await run(getThemeDraft, {}, EDITOR)).theme
    await live([], { footerLinks: variants.footerLinks })
    const footer = async (language: 'fa' | 'en' = 'en') => (await run(getShop, {}, VISITOR)).links[language]!.footer
    expect((await footer()).map(item => item.label)).toEqual(['Elsewhere', 'Our lamp', 'Home', ''])
    await run(publishPage, { page: about.ref }, MANAGER)
    expect(await footer()).toEqual([
      { label: 'Elsewhere', href: 'https://example.com/a' }, { label: 'About us', href: '/en/page/about-us' },
      { label: 'Our lamp', href: `/en/product/table-lamp` }, { label: 'Home', href: '/en/category/home' },
      // The browser names it.
      { label: '', href: '/en/search' },
    ])
    expect((await footer('fa'))[1]).toEqual({ label: 'درباره‌ی ما', href: `/fa/page/${encodeURIComponent('درباره-ی-ما')}` })
    await run(unpublishPage, { page: about.ref }, MANAGER)
    expect((await footer()).map(item => item.label)).not.toContain('About us')
    for (const link of ['javascript:alert(1)', '//evil.example', 'http://example.com', 'T-9999']) {
      await expect(run(setLinks, { place: 'header', links: [{ link }] }, EDITOR)).rejects.toBeInstanceOf(Error)
    }
  })
})

describe('options that a shop can switch on', () => {
  it('own columns and seals reach the footer in the language of the visitor', async () => {
    await live([], {
      footerColumns: [{ title: { en: 'Help', fa: 'راهنما' }, links: [{ link: 'C-1' }] }, { title: { en: 'Empty' }, links: [{ link: 'C-9999' }] }],
      footerSeals: [
        { name: { en: 'Seal' }, link: 'https://seal.example/?id=1', imageAddress: 'https://seal.example/logo?id=1' },
        { link: 'https://pay.example/a', image: 'M-1' }, { link: 'https://other.example/a', image: 'M-9999' },
      ],
    })
    const shop = await run(getShop, {}, VISITOR)
    expect(shop.links.en!.columns).toEqual([{ title: 'Help', links: [{ label: 'Home', href: '/en/category/home' }] }])
    expect(shop.links.fa!.columns).toMatchObject([{ title: 'راهنما' }])
    expect(shop.links.en!.seals).toEqual([
      { name: 'Seal', link: 'https://seal.example/?id=1', image: 'https://seal.example/logo?id=1' },
      { name: 'pay.example', link: 'https://pay.example/a', image: expect.stringContaining('/media/') },
      { name: 'other.example', link: 'https://other.example/a', image: null },
    ])
    expect(shop.variants).not.toHaveProperty('footerSeals')
    await expect(run(updateThemeDraft, { patch: { variants: { footerColumns: [{ links: [{ link: 'P-9999' }] }] } } }, EDITOR)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('texts of product pages are asked for only where they are shown', async () => {
    const notes = { productFacts: [{ icon: 'packaging', text: { en: 'Packed with care' } }], productBlocks: [{ title: { en: 'Returns' }, body: { en: 'Within a week' } }, { title: { en: 'No text' } }] }
    await live([])
    expect((await run(getShop, {}, VISITOR)).hasNotes).toBe(false)
    await live([], notes)
    const shop = await run(getShop, {}, VISITOR)
    expect(shop.hasNotes).toBe(true)
    expect(JSON.stringify(shop)).not.toContain('Packed with care')
    expect(await run(getProductNotes, { language: 'en' }, VISITOR)).toEqual({ facts: [{ icon: 'packaging', text: 'Packed with care' }], blocks: [{ title: 'Returns', body: 'Within a week' }] })
    await run(updateThemeDraft, { patch: { variants: { productFacts: [{ icon: 'gift', text: { en: 'Only drafted' } }] } } }, EDITOR)
    expect(JSON.stringify(await run(getProductNotes, { language: 'en' }, VISITOR))).not.toContain('Only drafted')
    const [row] = await db.select().from(staff)
    const editor = { type: 'staff', staffId: row!.id, name: 'E', role: 'editor' } as const
    const token = new URL((await run(createPreview, { language: 'en' }, editor)).url).searchParams.get('preview')!
    expect((await run(getPreviewProductNotes, { token, language: 'en' }, VISITOR)).facts).toEqual([{ icon: 'gift', text: 'Only drafted' }])
    await run(applyPreset, { preset: PRESET_IDS[0]! }, EDITOR)
    expect((await run(getThemeDraft, {}, EDITOR)).theme.variants.productFacts).toHaveLength(1)
  })

  it('looks replace the options of a spotlight, and drawings the letter of a category without a photo', async () => {
    const lamp = await productNamed('Table lamp')
    const photos = lamp.image ? [lamp.image.ref, 'M-1'] : ['M-1', 'M-2']
    const look = (en: string, image: string, color: string | null = null) => ({ label: { en }, image, color })
    const spot = async (looks: object[]) => {
      await live([{ id: 's', type: 'product-spotlight', settings: { product: lamp.ref, looks } }])
      return (await home()).sections[0]!.data as { choices: { label: string }[], image: { ref: string } }
    }
    expect((await spot([look('Warm', photos[0]!, '#ffcc88'), look('Cold', photos[1]!), look('Gone', 'M-9999')])).choices)
      .toMatchObject([{ label: 'Warm', swatch: '#ffcc88', price: null }, { label: 'Cold', swatch: null }])
    expect(await spot([look('Cold', photos[1]!)])).toMatchObject({ choices: [], image: { ref: photos[1] } })

    const bare = await run(createCategory, { name: { en: 'Bare' } }, EDITOR)
    await live([{ id: 't', type: 'category-tiles', settings: { categories: [bare.ref, 'C-1'], icons: [{ category: bare.ref, icon: 'lamp' }] } }])
    expect((await home()).sections[0]).toMatchObject({ data: { tiles: [{ name: 'Bare', icon: 'lamp' }, { icon: null }] } })
    expect((await home()).sections[0]!.settings).not.toHaveProperty('icons')
  })

  it('the point to keep in view goes with a photo everywhere', async () => {
    const lamp = (await run(getPublicProduct, { slug: 'table-lamp', language: 'en' }, VISITOR)) as { product: { media: { ref: string }[] } }
    const { ref } = lamp.product.media[0]!
    await run(updateMedia, { media: ref, focus: { x: 40, y: 10 } }, EDITOR)
    await live([{ id: 'r', type: 'product-row', settings: {} }])
    expect(JSON.stringify(await home())).toContain('"focus":{"x":40,"y":10}')
    const after = (await run(getPublicProduct, { slug: 'table-lamp', language: 'en' }, VISITOR)) as typeof lamp
    expect(after.product.media[0]).toMatchObject({ ref, focus: { x: 40, y: 10 } })
  })
})

describe('pages of the shop', () => {
  const open = (slug: string, language: 'fa' | 'en' = 'en') => run(getContentPage, { language, slug }, VISITOR)

  it('show visitors only what was published, and redirect old addresses', async () => {
    const created = await run(createPage, {
      title: { en: 'Shipping' }, seoDescription: { en: 'How we send' }, sections: [{ type: 'rich-text', settings: { body: { en: '<script>x</script> By post' } } }, { type: 'rich-text' }],
    }, EDITOR)
    expect(created).toMatchObject({ status: 'draft', slug: { en: 'shipping' }, paths: { en: '/en/page/shipping' }, sections: [{ id: 'rich-text-1' }, { id: 'rich-text-2' }] })
    await expect(open('shipping')).rejects.toMatchObject({ code: 'not_found' })
    await expect(run(publishPage, { page: created.ref }, EDITOR)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(run(publishPage, { page: created.ref }, mcpActor(new Set(['theme.publish'])))).rejects.toMatchObject({ code: 'approval_required' })
    await run(publishPage, { page: created.ref }, MANAGER)
    expect(await open('shipping')).toMatchObject({ page: { title: 'Shipping', seo: { description: 'How we send' }, sections: [{ id: 'rich-text-1' }] } })

    const edited = await run(updatePage, { page: created.ref, title: { en: 'Delivery' }, slug: { en: 'delivery' } }, EDITOR)
    expect(edited).toMatchObject({ status: 'published', unpublishedChanges: true })
    expect(await open('shipping')).toMatchObject({ page: { title: 'Shipping' } })
    expect(await open('delivery')).toEqual({ type: 'redirect', slug: 'shipping', permanent: false })
    expect((await everySitemapPath()).map(entry => entry.paths.en)).toContain('/en/page/shipping')
    await run(publishPage, { page: created.ref, expectedRevision: edited.revision }, MANAGER)
    expect(await open('shipping')).toEqual({ type: 'redirect', slug: 'delivery', permanent: true })
    await expect(run(updatePage, { page: created.ref, expectedRevision: 1, title: { en: 'x' } }, EDITOR)).rejects.toMatchObject({ code: 'conflict' })

    await run(deletePage, { page: created.ref }, MANAGER)
    for (const slug of ['shipping', 'delivery']) await expect(open(slug)).rejects.toMatchObject({ code: 'not_found' })
    expect((await everySitemapPath()).map(entry => entry.paths.en)).not.toContain('/en/page/delivery')
  })

  it('refuse a body that is not made of sections, and keep used photos from being deleted', async () => {
    const title = { en: 'Contact' }
    for (const sections of [[{ type: 'html' }], [{ type: 'rich-text', settings: { html: '<b>' } }]]) {
      await expect(run(createPage, { title, sections } as never, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    await expect(run(createPage, { title: {} }, EDITOR)).rejects.toMatchObject({ code: 'invalid_input' })
    const { ref } = await run(createPage, { title, sections: [{ type: 'banner', settings: { heading: { en: 'Hi' }, image: 'M-1' } }] }, EDITOR)
    expect((await run(getMedia, { media: 'M-1' }, EDITOR)).usedBy).toContain(ref)
    expect((await run(listPages, {}, EDITOR)).pages.find(item => item.ref === ref)).toMatchObject({ title, status: 'draft' })
  })
})

describe('presets', () => {
  it('are valid, all different, and replace the look but not the content', async () => {
    await editHome([{ id: 'mine', type: 'rich-text', settings: { heading: { en: 'My words' } } }])
    await run(updateThemeDraft, { patch: { style: { palette: { brand: '#123456' } }, variants: { footerText: { en: 'My footer' } } } }, EDITOR)
    const looks = new Set<string>()
    for (const preset of PRESET_IDS) {
      const kept = await run(applyPreset, { preset, keepColors: true }, EDITOR)
      expect(kept).toMatchObject({ addedSections: false, theme: { style: { palette: { brand: '#123456' } } } })
    }
    for (const preset of PRESET_IDS) {
      const { theme } = await run(applyPreset, { preset }, EDITOR)
      expect(theme.composition.home.sections).toMatchObject([{ id: 'mine' }])
      expect(theme.variants.footerText).toEqual({ en: 'My footer' })
      expect(theme.style).toMatchObject(THEME_PRESETS[preset].style)
      looks.add(JSON.stringify([theme.style, theme.variants]))
    }
    expect(looks.size).toBe(PRESET_IDS.length)
  })

  it('start an empty homepage, only in the draft', async () => {
    await editHome([])
    const live = await run(getShop, {}, VISITOR)
    const { addedSections, theme, revision } = await run(applyPreset, { preset: 'bazaar' }, EDITOR)
    expect([addedSections, theme.composition.home.sections.length > 2]).toEqual([true, true])
    expect(await run(getShop, {}, VISITOR)).toEqual(live)
    await expect(run(applyPreset, { preset: 'minimal', expectedRevision: revision - 1 }, EDITOR)).rejects.toMatchObject({ code: 'conflict' })
    expect((await run(getThemeDraft, {}, EDITOR)).revision).toBe(revision)
  })
})

describe('addresses', () => {
  it('that changed lead to the new ones, for products and categories', async () => {
    const { ref } = await productNamed('Wall clock')
    await run(updateProduct, { product: ref, slug: { en: 'big-clock' } }, EDITOR)
    expect(await run(getPublicProduct, { language: 'en', slug: 'wall-clock' }, VISITOR)).toEqual({ type: 'redirect', slug: 'big-clock' })
    const { categories } = await run(getMenu, { language: 'en' }, VISITOR)
    const stationery = categories.find(item => item.slug === 'stationery')!
    await run(updateCategory, { category: stationery.ref, slug: { en: 'paper' } }, EDITOR)
    expect(await run(getPublicCategory, { language: 'en', slug: 'stationery' }, VISITOR)).toEqual({ type: 'redirect', slug: 'paper' })
  })

  it('in the sitemap are the public ones, in every language, with pictures', async () => {
    const draft = await productNamed('Notebook')
    await run(updateProduct, { product: draft.ref, status: 'draft' }, EDITOR)
    await run(updateCategory, { category: 'C-2', visible: false }, EDITOR)
    const entries = await everySitemapPath()
    const paths = entries.map(entry => entry.paths.en)
    expect(paths).toEqual(expect.arrayContaining(['/en', '/en/products', '/en/category/home', '/en/product/big-clock']))
    expect(paths.join()).not.toMatch(/notebook|kitchen|mugs/)
    expect(entries.every(entry => entry.paths.fa)).toBe(true)

    const xml = sitemapXml('https://shop.example', [{ paths: { fa: '/fa/product/a&b', en: '/en/product/a' }, changedAt: null, images: ['/media/a.webp'],
      videos: [{ url: '/media/a.mp4', thumbnail: '/media/p.webp', title: '<Mug> \u0007', description: 'x', durationMs: 400 }] }], 'fa')
    expect(xml.match(/<url>/g)).toHaveLength(2)
    expect(xml).toContain('hreflang="x-default" href="https://shop.example/fa/product/a&#38;b"')
    expect(xml).toContain('<image:loc>https://shop.example/media/a.webp</image:loc>')
    expect(xml).toContain('<video:title>&#60;Mug&#62; </video:title>')
    expect(xml).toContain('<video:duration>1</video:duration>')
    expect(sitemapIndex('https://shop.example', 2)).toContain('<loc>https://shop.example/sitemap/1.xml</loc>')
  })
})
