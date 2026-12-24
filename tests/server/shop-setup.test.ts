import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { socialAddress, socialLinks } from '../../shared/social'
import { themeSchema } from '../../shared/theme/schema'
import { themeVersions } from '../../server/db/schema'
import { VISITOR } from '../../server/operations/actor'
import { createProduct, listProducts, updateProduct } from '../../server/operations/catalog/products'
import { trackOrder } from '../../server/operations/orders/track'
import { getSelling, updateSelling } from '../../server/operations/selling'
import { getSettings, updateSettings } from '../../server/operations/settings'
import { getPage } from '../../server/operations/storefront'
import { OWNER } from '../support/database'
import { testShop } from '../support/selling'
import type { Shop } from '../support/selling'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let shop: Shop
beforeAll(async () => { shop = await testShop() })
afterAll(() => shop.close())

describe('delivery that the carrier collects', () => {
  const setDelivery = (...delivery: object[]) => shop.run(updateSelling, { patch: { delivery } }, OWNER)
  const freight = { id: 'freight', name: { en: 'Freight' }, priceType: 'collect' }

  it('has no price, and is never taken for a free one', async () => {
    await expect(setDelivery({ ...freight, price: 0 })).rejects.toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'delivery.0.price' }] } })
    await expect(setDelivery({ id: 'post', name: { en: 'Post' } })).rejects.toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'delivery.0.price', message: expect.stringContaining('collect') }] } })
    await setDelivery(freight, { id: 'free', name: { en: 'Free' }, price: 0 })
    expect((await shop.run(getSelling, {}, OWNER)).doc.delivery).toMatchObject([{ priceType: 'collect', price: null }, { priceType: 'fixed', price: 0 }])

    const basket = await shop.basket([await shop.product(5)])
    const { delivery } = await shop.view(basket)
    expect(delivery.map(({ price }) => price)).toEqual([{ amount: 0, currency: 'IRR', collect: true }, { amount: 0, currency: 'IRR' }])
  })

  it('is told on the order to the customer and staff, and is not in the total', async () => {
    await setDelivery(freight, { id: 'free', name: { en: 'Free' }, price: 0 })
    const variant = await shop.product(5)
    const { number, key } = await shop.place(await shop.basket([variant]), { delivery: 'freight', payment: 'cash-on-delivery' })
    expect(await shop.order(number)).toMatchObject({ total: 1_000_000, delivery: { id: 'freight', price: 0, collect: true } })
    expect(await shop.run(trackOrder, { number, key, language: 'en' }, VISITOR)).toMatchObject({ total: { amount: 1_000_000 }, delivery: { price: { amount: 0, collect: true } } })
    const free = await shop.place(await shop.basket([variant]), { delivery: 'free', payment: 'cash-on-delivery' })
    expect((await shop.order(free.number)).delivery.collect).toBe(false)
  })

  it('can be paid by the shop from an amount on', async () => {
    await setDelivery({ ...freight, freeOver: 3_000_000 })
    const basket = await shop.basket([await shop.product(5)])
    expect((await shop.view(basket)).delivery[0]).toMatchObject({ price: { collect: true }, freeAfter: { amount: 2_000_000 } })
    const large = await shop.basket([await shop.product(5), 3])
    expect((await shop.view(large)).delivery[0]).toMatchObject({ price: { amount: 0, currency: 'IRR' }, freeAfter: null })
    expect((await shop.view(large)).delivery[0]!.price.collect).toBeUndefined()
  })

  it('is not slipped under somebody who saw a free one', async () => {
    await setDelivery({ id: 'post', name: { en: 'Post' }, price: 0 })
    const basket = await shop.basket([await shop.product(5)])
    const { fingerprint } = await shop.view(basket)
    await setDelivery({ ...freight, id: 'post' })
    await expect(shop.place(basket, { fingerprint })).rejects.toMatchObject({ details: { reason: 'basket_changed' } })
    await shop.place(basket)
  })
})

describe('social links and opening hours', () => {
  it.each([
    ['instagram', 'https://www.instagram.com/my.shop/?igsh=1', 'https://www.instagram.com/my.shop/?igsh=1'],
    ['instagram', ' @my.shop ', 'https://instagram.com/my.shop'], ['telegram', 't.me/myshop', 'https://t.me/myshop'],
    ['whatsapp', 'https://wa.me/989121234567', 'https://wa.me/989121234567'], ['x', 'https://twitter.com/a', 'https://twitter.com/a'],
    ['instagram', 'https://instagram.com', null], ['instagram', 'https://instagram.com.evil.example/a', null], ['instagram', 'https://evilinstagram.com/a', null],
    ['instagram', 'http://instagram.com/a', null], ['instagram', 'javascript:alert(1)//instagram.com/a', null], ['telegram', 'https://a:b@t.me/a', null],
    ['telegram', 'https://t.me:444/a', null], ['whatsapp', '@me', null], ['telegram', 'https://instagram.com/a', null], ['x', '', null], ['x', 'x.com/a b', null],
  ] as const)('%s takes %j as %j', (id, text, address) => {
    expect(socialAddress(id, text)).toBe(address)
    if (address) expect(socialAddress(id, address)).toBe(address)
  })

  it('are saved, and changed one by one', async () => {
    await shop.run(updateSettings, { patch: { contact: { social: { telegram: '@myshop', instagram: 'instagram.com/myshop' }, hours: { en: '10 to 20', fa: '۱۰ تا ۲۰' } } } }, OWNER)
    await shop.run(updateSettings, { patch: { contact: { social: { telegram: null, bale: '@myshop' } } } }, OWNER)
    const { doc } = await shop.run(getSettings, {}, OWNER)
    expect(doc.contact).toMatchObject({ hours: { en: '10 to 20', fa: '۱۰ تا ۲۰' }, social: { instagram: 'https://instagram.com/myshop', bale: 'https://ble.ir/myshop' } })
    expect(socialLinks(doc.contact.social).map(({ id }) => id)).toEqual(['instagram', 'bale'])
    await expect(shop.run(updateSettings, { patch: { contact: { social: { telegram: 'https://evil.example/a' } } } }, OWNER))
      .rejects.toMatchObject({ code: 'invalid_input', details: { issues: [{ path: 'contact.social.telegram', reason: 'bad_social' }] } })
    await expect(shop.run(updateSettings, { patch: { contact: { social: { myspace: '@a' } } } }, OWNER)).rejects.toMatchObject({ code: 'invalid_input' })
  })
})

it('"See all" of a row leads where the shop says, and nowhere when that is hidden', async () => {
  const product = await shop.run(createProduct, { title: { en: 'Linked cup' }, status: 'active', variants: [{ price: 1000, stock: 1 }] }, OWNER)
  let version = 0
  const row = async (settings: object) => {
    const chosen = [{ id: 'row', type: 'product-row', settings: { source: 'chosen', products: [other.ref], ...settings } }]
    await shop.db.insert(themeVersions).values({ version: ++version, doc: themeSchema.parse({ composition: { home: { sections: chosen } } }) })
    const { sections } = await shop.run(getPage, { page: 'home', language: 'en' }, VISITOR)
    return (sections[0] as { data: { href: string | null } }).data.href
  }
  const other = await shop.run(createProduct, { title: { en: 'Shown cup' }, status: 'active', variants: [{ price: 1000, stock: 1 }] }, OWNER)
  expect(await row({})).toBe('/en/products')
  expect(await row({ showAllLink: '/products?max=5000' })).toBe('/en/products?max=5000')
  expect(await row({ showAllLink: product.ref })).toBe('/en/product/linked-cup')
  await shop.run(updateProduct, { product: product.ref, status: 'draft' }, OWNER)
  expect(await row({ showAllLink: product.ref })).toBeNull()
  expect((await shop.run(listProducts, { query: 'Linked cup' }, OWNER)).products[0]).toMatchObject({ slug: { en: 'linked-cup' } })
})
