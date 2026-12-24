import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditLog, baskets, orders, payments, products, stockReservations, variants } from '../../server/db/schema'
import { VISITOR } from '../../server/operations/actor'
import { adjustStock } from '../../server/operations/catalog/stock'
import { deleteProduct, getProduct, listProducts, listStock, updateProduct } from '../../server/operations/catalog/products'
import { configureDriver } from '../../server/operations/drivers'
import { acceptBasket, addToBasket, cleanBaskets, setBasketDiscount, setInBasket } from '../../server/operations/orders/basket'
import { createDiscount, discountAmount, getDiscount } from '../../server/operations/orders/discounts'
import { cancelOrder } from '../../server/operations/orders/manage'
import { findPlacedOrder, getCheckout } from '../../server/operations/orders/place'
import { connectionOf } from '../../server/security/address'
import { checkSelling, getSelling, updateSelling } from '../../server/operations/selling'
import { parseReference } from '../../shared/references'
import { OWNER } from '../support/database'
import { CONTACT, testShop } from '../support/selling'
import type { Shop } from '../support/selling'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let shop: Shop
beforeAll(async () => { shop = await testShop() })
afterAll(() => shop.close())

const reason = (value: string) => ({ code: 'conflict', details: { reason: value } })
const outcomes = async (tries: Promise<unknown>[]) => (await Promise.allSettled(tries)).map(result => result.status === 'fulfilled' ? 'ok' : (result.reason as { details: { reason: string } }).details.reason).sort()
const setPrice = (variant: string, price: number) => shop.db.update(variants).set({ price }).where(eq(variants.id, parseReference('V', variant)!))
const productOf = async (variant: string) => {
  const [row] = await shop.db.select({ id: variants.productId }).from(variants).where(eq(variants.id, parseReference('V', variant)!))
  return `P-${row!.id}`
}

describe('basket', () => {
  it('keeps only a hash of its token, and adds the same thing up', async () => {
    const cup = await shop.product(8)
    const basket = await shop.basket([cup, 2], [cup, 1])
    expect(await shop.view(basket)).toMatchObject({ count: 3, changed: false, subtotal: { amount: 3_000_000, currency: 'IRR' }, lines: [{ quantity: 3, most: 8 }] })
    expect(JSON.stringify(await shop.db.select().from(baskets))).not.toContain(basket)
    expect(await shop.view('hojreh_basket_guess')).toMatchObject({ count: 0, lines: [] })
  })

  it('refuses more than there is or than the shop allows, and says how many are possible', async () => {
    const [few, many] = [await shop.product(2), await shop.product(500)]
    const add = (variant: string, quantity: number) => shop.run(addToBasket, { basket: null, language: 'en', variant, quantity }, VISITOR)
    await expect(add(few, 3)).rejects.toMatchObject({ details: { reason: 'not_enough_stock', most: 2 } })
    // The real stock of 500 is not told.
    await expect(add(many, 11)).rejects.toMatchObject({ details: { reason: 'item_limit', most: 10 } })
    await expect(add(await shop.product(0), 1)).rejects.toMatchObject(reason('sold_out'))
    const basket = await shop.basket([few, 1])
    await expect(shop.run(setInBasket, { basket, language: 'en', variant: few, quantity: 3 }, VISITOR)).rejects.toMatchObject(reason('not_enough_stock'))
    expect(await shop.run(setInBasket, { basket, language: 'en', variant: few, quantity: 0 }, VISITOR)).toMatchObject({ count: 0, lines: [] })
  })

  it('explains what changed since the visitor looked, and takes no order before they have seen it', async () => {
    const [dearer, fewer, gone] = [await shop.product(9), await shop.product(9), await shop.product(9)]
    const basket = await shop.basket([dearer, 1], [fewer, 5], [gone, 1])
    await setPrice(dearer, 1_200_000)
    await shop.run(adjustStock, { items: [{ variant: fewer, change: -7 }], reason: 'damaged' }, OWNER)
    await shop.run(updateProduct, { product: await productOf(gone), status: 'archived' }, OWNER)
    const view = await shop.view(basket)
    expect(view.lines.map(line => line.changes)).toEqual([
      [{ type: 'price', before: { amount: 1_000_000, currency: 'IRR' } }], [{ type: 'quantity', before: 5 }], [{ type: 'gone' }],
    ])
    expect(view).toMatchObject({ changed: true, count: 3, subtotal: { amount: 3_200_000 } })
    await expect(shop.place(basket)).rejects.toMatchObject(reason('basket_changed'))
    expect(await shop.run(acceptBasket, { basket, language: 'en' }, VISITOR)).toMatchObject({ changed: false, count: 3 })
    expect((await shop.place(basket)).number).toMatch(/^O-/)
  })

  it('still names a deleted product, and forgets baskets nobody came back to', async () => {
    const cup = await shop.product(3, 1000, 'Lost cup')
    const basket = await shop.basket([cup])
    await shop.run(deleteProduct, { product: await productOf(cup) }, OWNER)
    expect((await shop.view(basket)).lines).toMatchObject([{ title: 'Lost cup', slug: null, changes: [{ type: 'gone' }] }])
    await shop.db.update(baskets).set({ expiresAt: sql`now() - interval '1 second'` })
    expect((await shop.view(basket)).lines).toEqual([])
    await shop.run(cleanBaskets, {}, { type: 'system', reason: 'test' })
    expect(await shop.db.$count(baskets)).toBe(0)
  })
})

describe('placing an order', () => {
  it('copies everything, holds the goods and empties the basket', async () => {
    const cup = await shop.product(5, 1_000_000, 'Blue cup')
    const basket = await shop.basket([cup, 2])
    const { number, payOnline } = await shop.place(basket)
    expect(payOnline).toBe(true)
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 2 })
    expect((await shop.view(basket)).count).toBe(0)

    await shop.db.update(products).set({ title: { en: 'Other' } }).where(eq(products.id, parseReference('P', await productOf(cup))!))
    await setPrice(cup, 9_000_000)
    await shop.run(updateSelling, { patch: { limits: { perItem: 9 } } }, OWNER)
    const order = await shop.order(number)
    expect(order).toMatchObject({
      paymentState: 'pending', fulfilment: 'new', stock: 'held', subtotal: 2_000_000, total: 2_500_000, delivery: { id: 'post', price: 500_000 },
      items: [{ title: { en: 'Blue cup' }, unitPrice: 1_000_000, quantity: 2, total: 2_000_000 }],
    })
    const [row] = await shop.db.select().from(orders).where(eq(orders.number, number))
    expect(row).toMatchObject({ phone: '+989123456789', address: { postalCode: '1234567891', province: 'tehran' }, note: 'زنگ نزنید' })
    await shop.run(updateSelling, { patch: { limits: { perItem: 10 } } }, OWNER)
  })

  it('makes one order of a double tap, also at the same moment', async () => {
    const cup = await shop.product(10)
    const basket = await shop.basket([cup, 2])
    const key = randomUUID()
    const placed = await Promise.all(Array.from({ length: 6 }, () => shop.place(basket, { key, expectedTotal: 2_500_000 })))
    expect(new Set(placed.map(order => order.number)).size).toBe(1)
    expect(await shop.place(basket, { key, expectedTotal: 2_500_000 })).toEqual(placed[0])
    expect(await shop.stock(cup)).toEqual({ stock: 10, held: 2 })
    // Another tab with a key of its own finds the basket empty.
    await expect(shop.place(basket, { expectedTotal: 2_500_000 })).rejects.toMatchObject(reason('basket_empty'))
  })

  it('sells the last one once', async () => {
    const cup = await shop.product(1)
    const carts = await Promise.all(Array.from({ length: 8 }, () => shop.basket([cup])))
    expect(await outcomes(carts.map((basket, index) => shop.place(basket, { payment: index % 2 ? 'zarinpal' : 'cash-on-delivery', expectedTotal: 1_500_000 }))))
      .toEqual([...Array(7).fill('basket_changed'), 'ok'])
    const { stock, held } = await shop.stock(cup)
    expect(stock - held).toBe(0)
  })

  it('does not lock up when baskets hold the same things in another order', async () => {
    const [a, b, c] = [await shop.product(50), await shop.product(50), await shop.product(50)]
    const carts = await Promise.all(Array.from({ length: 12 }, (_, index) => shop.basket(...(index % 2 ? [a, b, c] : [c, b, a]).map((item): [string] => [item]))))
    const adjust = Array.from({ length: 6 }, () => shop.run(adjustStock, { items: [{ variant: c, change: 1 }, { variant: a, change: 1 }], reason: 'received' }, OWNER))
    expect(await outcomes([...carts.map(basket => shop.place(basket, { payment: 'cash-on-delivery', expectedTotal: 3_500_000 })), ...adjust])).toEqual(Array(18).fill('ok'))
    expect([await shop.stock(a), await shop.stock(b)]).toEqual([{ stock: 44, held: 0 }, { stock: 38, held: 0 }])
  })

  it('keeps staff from taking away what an order holds', async () => {
    const cup = await shop.product(3)
    await shop.place(await shop.basket([cup, 2]))
    await expect(shop.run(adjustStock, { items: [{ variant: cup, change: -2 }], reason: 'lost' }, OWNER)).rejects.toMatchObject(reason('held_for_orders'))
    await expect(shop.run(deleteProduct, { product: await productOf(cup) }, OWNER)).rejects.toMatchObject(reason('held_for_orders'))
    await shop.run(adjustStock, { items: [{ variant: cup, change: -1 }], reason: 'lost' }, OWNER)
  })

  it('names every wrong field at once, and lets other countries write as they do', async () => {
    const basket = await shop.basket([await shop.product(3)])
    const wrong = { name: '', phone: '0912', province: 'atlantis', postalCode: '123' }
    await expect(shop.place(basket, { contact: wrong })).rejects.toMatchObject({
      code: 'invalid_input', details: { issues: ['province', 'name', 'phone', 'postalCode'].map(field => ({ path: `contact.${field}` })) },
    })
    const abroad = { country: 'DE', province: 'Berlin', phone: '+49 30 1234567', postalCode: '10115' }
    await expect(shop.place(basket, { contact: abroad })).rejects.toMatchObject(reason('no_delivery'))
    await shop.run(updateSelling, { patch: { delivery: [
      { id: 'post', name: { en: 'Post' }, price: 500_000, freeOver: 50_000_000, regions: [{ country: 'IR' }, { country: 'DE' }] },
      { id: 'courier', name: { en: 'Courier' }, price: 900_000, regions: [{ country: 'IR', provinces: ['tehran'] }] },
    ] } }, OWNER)
    await shop.place(basket, { contact: abroad })
    const { countries } = await shop.run(getCheckout, { basket: null, language: 'fa' }, VISITOR)
    expect(countries).toMatchObject([{ code: 'IR', provinces: { length: 31 } }, { code: 'DE', provinces: null }])
  })

  it('keeps to the shop\'s limits, regions and ways to pay', async () => {
    const cup = await shop.product(100, 5_000_000)
    const basket = await shop.basket([cup, 2])
    await expect(shop.place(basket, { delivery: 'courier', contact: { province: 'fars' } })).rejects.toMatchObject(reason('no_delivery'))
    await expect(shop.place(basket, { payment: 'test' })).rejects.toMatchObject(reason('no_payment'))
    await expect(shop.place(basket, { expectedTotal: 1 })).rejects.toMatchObject(reason('basket_changed'))
    await shop.run(updateSelling, { patch: { limits: { minimum: 20_000_000 } } }, OWNER)
    await expect(shop.place(basket)).rejects.toMatchObject(reason('minimum'))
    await shop.run(updateSelling, { patch: { limits: { minimum: 0 }, ordering: { open: false, message: { en: 'Back on Saturday' } } } }, OWNER)
    await expect(shop.place(basket)).rejects.toMatchObject(reason('ordering_paused'))
    expect((await shop.view(basket)).ordering).toEqual({ open: false, message: 'Back on Saturday' })
    await shop.run(updateSelling, { patch: { ordering: { open: true } } }, OWNER)
    // Free delivery from 50,000,000 rials.
    await shop.run(setInBasket, { basket, language: 'en', variant: cup, quantity: 10 }, VISITOR)
    expect(await shop.order((await shop.place(basket)).number)).toMatchObject({ total: 50_000_000, delivery: { price: 0 } })
  })

  it('takes goods at once for payment on delivery', async () => {
    const cup = await shop.product(4)
    const { number, payOnline } = await shop.place(await shop.basket([cup, 3]), { payment: 'cash-on-delivery' })
    expect(payOnline).toBe(false)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'on-delivery', stock: 'taken', endsAt: null })
    expect(await shop.stock(cup)).toEqual({ stock: 1, held: 0 })
  })

  it('writes nothing about the customer into the audit log', async () => {
    const { number } = await shop.place(await shop.basket([await shop.product(4)]))
    const entries = await shop.db.select().from(auditLog).where(eq(auditLog.target, number))
    expect(entries).toMatchObject([{ operation: 'checkout.place', actorType: 'visitor', after: { total: 1_500_000 } }])
    const everything = JSON.stringify(await shop.db.select().from(auditLog))
    for (const secret of [CONTACT.name, CONTACT.address, '9123456789', '1234567891', CONTACT.note]) expect(everything).not.toContain(secret)
  })
})

describe('discount codes', () => {
  const create = (input: object) => shop.run(createDiscount, { kind: 'percent', value: 10, ...input } as never, OWNER)
  const use = (basket: string, code: string) => shop.run(setBasketDiscount, { basket, language: 'en', code }, VISITOR)

  it('never costs less than nothing, and rounds to whole tomans', () => {
    expect(discountAmount({ kind: 'amount', value: 5000 }, 3000)).toBe(3000)
    expect(discountAmount({ kind: 'percent', value: 100 }, 3000)).toBe(3000)
    for (const subtotal of [10, 990, 123_450, 9_999_990]) {
      for (let value = 1; value <= 100; value++) {
        const off = discountAmount({ kind: 'percent', value }, subtotal)
        expect(off % 10).toBe(0)
        expect(off).toBeGreaterThanOrEqual(0)
        expect(off).toBeLessThanOrEqual(subtotal)
      }
    }
  })

  it('reads a code however it is typed and explains why one does not work', async () => {
    await create({ code: 'nowruz-1405' })
    await create({ code: 'BIG', minimum: 99_000_000 })
    await create({ code: 'OLD', endsAt: '2020-01-01T00:00:00Z' })
    await create({ code: 'SOON', startsAt: '2099-01-01T00:00:00Z' })
    const basket = await shop.basket([await shop.product(5)])
    expect(await use(basket, ' Nowruz-۱۴۰۵ ')).toMatchObject({ discount: { code: 'NOWRUZ-1405', amount: { amount: 100_000 }, problem: null }, goods: { amount: 900_000 } })
    for (const [code, problem] of [['BIG', 'minimum'], ['OLD', 'ended'], ['SOON', 'not-yet'], ['NOPE', 'unknown']]) {
      await expect(use(basket, code!)).rejects.toMatchObject({ code: 'invalid_input', details: { reason: `discount_${problem}` } })
    }
    expect(await shop.order((await shop.place(basket)).number)).toMatchObject({ discount: { code: 'NOWRUZ-1405', amount: 100_000 }, total: 1_400_000 })
  })

  it('gives out the last use once, however many order at the same time', async () => {
    await create({ code: 'THREE', totalLimit: 3 })
    const cup = await shop.product(50)
    const carts = await Promise.all(Array.from({ length: 9 }, () => shop.basket([cup])))
    for (const basket of carts) await use(basket, 'THREE')
    const tries = carts.map((basket, index) => shop.place(basket, { contact: { phone: `0912000000${index}` }, expectedTotal: 1_400_000 }))
    expect(await outcomes(tries)).toEqual([...Array(6).fill('discount_used-up'), 'ok', 'ok', 'ok'])
    // A cancelled order gives its use back.
    const [row] = await shop.db.select().from(orders).where(eq(orders.discountCode, 'THREE'))
    await shop.run(cancelOrder, { order: row!.number }, OWNER)
    const basket = await shop.basket([cup])
    expect((await use(basket, 'THREE')).discount?.problem).toBeNull()
  })

  it('counts by phone number, however it is written', async () => {
    await create({ code: 'ONCE', phoneLimit: 1 })
    const cup = await shop.product(50)
    const phones = ['09351112233', '+98 935 111 2233', '۰۹۳۵۱۱۱۲۲۳۳', '00989351112233']
    const carts = await Promise.all(phones.map(() => shop.basket([cup])))
    for (const basket of carts) await use(basket, 'ONCE')
    expect(await outcomes(carts.map((basket, index) => shop.place(basket, { contact: { phone: phones[index] }, expectedTotal: 1_400_000 }))))
      .toEqual([...Array(3).fill('discount_used-by-you'), 'ok'])
  })

  it('settles an order that costs nothing without asking a provider', async () => {
    await create({ code: 'GIFT', kind: 'percent', value: 100 })
    await shop.run(updateSelling, { patch: { delivery: [{ id: 'post', name: { en: 'Post' }, price: 500_000, freeOver: 0 }] } }, OWNER)
    const cup = await shop.product(2)
    const basket = await shop.basket([cup])
    await use(basket, 'GIFT')
    const { number, payOnline } = await shop.place(basket)
    expect(payOnline).toBe(false)
    expect(await shop.order(number)).toMatchObject({ total: 0, paymentState: 'paid', stock: 'taken', payments: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 1, held: 0 })
    expect(await shop.db.$count(payments)).toBeGreaterThan(0)
    expect(await shop.db.$count(stockReservations, eq(stockReservations.variantId, parseReference('V', cup)!))).toBe(0)
  })
})

describe('orders that hold goods without being paid', () => {
  it('are limited for each phone number, also from several baskets at once', async () => {
    await shop.run(updateSelling, { patch: { limits: { openPerPhone: 3 } } }, OWNER)
    const cup = await shop.product(50)
    const phone = '09351110000'
    const carts = await Promise.all(Array.from({ length: 5 }, () => shop.basket([cup])))
    const tries = await Promise.allSettled(carts.map((basket, index) => shop.place(basket, { contact: { phone }, payment: index % 2 ? 'manual-transfer' : 'cash-on-delivery' })))
    const made = tries.flatMap(item => item.status === 'fulfilled' ? [item.value.number] : [])
    expect(made).toHaveLength(3)
    expect(tries.flatMap(item => item.status === 'rejected' ? [item.reason] : [])).toMatchObject(Array(2).fill(reason('too_many_open')))
    await shop.run(cancelOrder, { order: made[0]! }, OWNER)
    await shop.place(await shop.basket([cup]), { contact: { phone } })
    await shop.run(updateSelling, { patch: { limits: { openPerPhone: 0 } } }, OWNER)
  })

  it('are limited for each internet address within a day, whatever became of them', async () => {
    const cup = await shop.product(50)
    const place = async (source: string, payment = 'zarinpal') => shop.place(await shop.basket([cup]), { source, payment })
    expect((await shop.run(getSelling, {}, OWNER)).doc.limits.unpaidPerAddress).toBe(30)
    await shop.run(updateSelling, { patch: { limits: { unpaidPerAddress: 4 } } }, OWNER)
    // Paid at the door, open or cancelled: these say nothing about the address.
    const atTheDoor = await Promise.all(Array.from({ length: 5 }, () => place('one', 'cash-on-delivery')))
    await shop.run(cancelOrder, { order: atTheDoor[0]!.number }, OWNER)
    let last = ''
    for (let count = 0; count < 4; count++) last = (await place('one')).number
    await expect(place('one')).rejects.toMatchObject({ details: { reason: 'too_many_from_here' } })
    await place('two')
    await shop.later(last, 25 * 60)
    await place('one')
    await shop.run(cleanBaskets, {}, { type: 'system', reason: 'test' })
    const [row] = await shop.db.select({ source: orders.source }).from(orders).where(eq(orders.number, last))
    expect(row!.source).toBeNull()
  })

  it('count one connection as one, and nobody behind a proxy that is not known', () => {
    expect(connectionOf('203.0.113.9')).toBe('203.0.113.9')
    expect(connectionOf('::ffff:203.0.113.9')).toBe('203.0.113.9')
    expect(connectionOf('2001:db8:1:2:aaaa::1')).toBe(connectionOf('2001:DB8:1:2::9'))
    expect(connectionOf('2001:db8:1:3::1')).not.toBe(connectionOf('2001:db8:1:2::1'))
    for (const address of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1', 'unknown', '']) expect(connectionOf(address), address).toBeNull()
  })
})

it('does not order another thing that costs the same', async () => {
  const [seen, other] = [await shop.product(5), await shop.product(5)]
  const basket = await shop.basket([seen])
  const { fingerprint } = await shop.view(basket)
  // In another tab.
  await shop.run(setInBasket, { basket, language: 'en', variant: seen, quantity: 0 }, VISITOR)
  await shop.run(addToBasket, { basket, language: 'en', variant: other, quantity: 1 }, VISITOR)
  await expect(shop.place(basket, { fingerprint })).rejects.toMatchObject({ details: { reason: 'basket_changed' } })
  expect((await shop.place(basket)).number).toMatch(/^O-/)
})

it('finds an order whose answer got lost, only with the basket and the key', async () => {
  const [basket, stranger] = [await shop.basket([await shop.product(5)]), await shop.basket([await shop.product(5)])]
  const key = randomUUID()
  const find = (token: string | null, wanted: string) => shop.run(findPlacedOrder, { basket: token, key: wanted }, VISITOR)
  expect(await find(basket, key)).toEqual({ order: null })
  const { number, key: secret } = await shop.place(basket, { key })
  expect(await find(basket, key)).toEqual({ order: { number, key: secret } })
  for (const [token, wanted] of [[stranger, key], [null, key], [basket, randomUUID()]] as const) expect(await find(token, wanted)).toEqual({ order: null })
})

it('tells staff how much of the stock is held for unfinished orders', async () => {
  const cup = await shop.product(5)
  await shop.place(await shop.basket([cup, 3]))
  const ref = await productOf(cup)
  expect((await shop.run(getProduct, { product: ref }, OWNER)).variants).toMatchObject([{ stock: 5, held: 3 }])
  const [found] = (await shop.run(listStock, { query: ref }, OWNER)).products
  expect(found!.variants).toMatchObject([{ ref: cup, stock: 5, held: 3 }])
  expect((await shop.run(listProducts, { query: ref }, OWNER)).products).toMatchObject([{ stock: 5, held: 3 }])
  // Two can still be sold, so it counts as running low.
  expect((await shop.run(listStock, { query: ref, stock: 'low' }, OWNER)).total).toBe(1)
})

it('says what keeps customers from ordering', async () => {
  const blockers = async () => (await shop.run(checkSelling, {}, OWNER)).blockers
  await shop.product(1)
  expect(await shop.run(checkSelling, {}, OWNER)).toMatchObject({ ready: true, blockers: [], payments: [{ id: 'zarinpal', test: true }, { id: 'manual-transfer', test: false }, { id: 'cash-on-delivery', test: false }] })
  const turn = async (enabled: boolean) => {
    for (const id of ['manual-transfer', 'cash-on-delivery']) await shop.run(configureDriver, { kind: 'payment', id, enabled }, OWNER)
  }
  await turn(false)
  await shop.run(updateSelling, { patch: { ordering: { open: false } } }, OWNER)
  expect(await blockers()).toEqual(['only-test-payment', 'paused'])
  await turn(true)
  await shop.run(updateSelling, { patch: { ordering: { open: true } } }, OWNER)
  expect(await blockers()).toEqual([])
})

it('reads one discount code with its uses', async () => {
  const { ref } = await shop.run(createDiscount, { code: 'one-code', kind: 'percent', value: 10 }, OWNER)
  expect(await shop.run(getDiscount, { discount: ref }, OWNER)).toMatchObject({ code: 'ONE-CODE', value: 10, used: 0, revision: 1 })
  await expect(shop.run(getDiscount, { discount: 'D-9999' }, OWNER)).rejects.toMatchObject({ code: 'not_found' })
})
