import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { jobs, orders, payments, variants } from '../../server/db/schema'
import { loadDriver } from '../../server/drivers/registry'
import { jobHandler } from '../../server/jobs/handler'
import { runNextJob } from '../../server/jobs/worker'
import { VISITOR } from '../../server/operations/actor'
import { createProduct } from '../../server/operations/catalog/products'
import { configureDriver } from '../../server/operations/drivers'
import { addToBasket, getBasket } from '../../server/operations/orders/basket'
import type { BasketView } from '../../server/operations/orders/basket'
import { placeOrder } from '../../server/operations/orders/place'
import { getOrder } from '../../server/operations/orders/read'
import { updateSelling } from '../../server/operations/selling'
import { startPayment } from '../../server/payments'
import type { PaymentServices } from '../../server/payments'
import { parseReference, toReference } from '../../shared/references'
import { OWNER, testDatabase } from './database'
import { driverRuntime, secretBox, services as started } from './runtime'
import { MERCHANT, startZarinpal } from './zarinpal'

export const CONTACT = {
  name: 'سارا نمونه', phone: '۰۹۱۲ ۳۴۵ ۶۷۸۹', country: 'IR', province: 'tehran', city: 'تهران', address: 'خیابان نمونه، پلاک ۵', postalCode: '۱۲۳۴۵-۶۷۸۹۱', note: 'زنگ نزنید',
}

export type Shop = Awaited<ReturnType<typeof testShop>>

/** A shop that sells: a local stand-in for Zarinpal, bank transfer, payment on delivery and two ways to deliver. */
export async function testShop() {
  const { pool, db, run } = await testDatabase()
  const bank = await startZarinpal()
  Object.assign(driverRuntime, { zarinpalUrl: bank.url, testDrivers: true })
  Object.assign(started, { db, run })
  await run(configureDriver, { kind: 'payment', id: 'zarinpal', enabled: true, patch: { merchantId: MERCHANT } }, OWNER)
  await run(configureDriver, { kind: 'payment', id: 'manual-transfer', enabled: true, patch: { holder: 'Sample Shop', card: '6037990000000006' } }, OWNER)
  await run(configureDriver, { kind: 'payment', id: 'cash-on-delivery', enabled: true, patch: {} }, OWNER)
  // Nearly all orders here are by the same person. The tests of the limit set one.
  await run(updateSelling, { patch: { limits: { openPerPhone: 0 }, delivery: [
    { id: 'post', name: { fa: 'پست', en: 'Post' }, price: 500_000, freeOver: 50_000_000 },
    { id: 'courier', name: { en: 'Courier' }, price: 900_000, regions: [{ country: 'IR', provinces: ['tehran'] }] },
  ] } }, OWNER)
  const services: PaymentServices = {
    db, run, url: 'https://shop.example',
    driver: (id, options) => loadDriver(db, 'payment', id, { secretBox, runtime: driverRuntime, ...options }),
  }
  const handler = jobHandler(services, { db, run, url: services.url, driver: id => loadDriver(db, 'messaging', id, { secretBox, runtime: driverRuntime }) })

  return {
    pool, db, run, bank, services, handler,

    /** Adds a product with one variant. Returns the variant's reference. */
    async product(stock: number, price = 1_000_000, title = 'Sample cup') {
      const { ref } = await run(createProduct, { title: { en: title }, status: 'active', variants: [{ price, stock }] }, OWNER)
      const [row] = await db.select({ id: variants.id }).from(variants).where(eq(variants.productId, parseReference('P', ref)!))
      return toReference('V', row!.id)
    },

    async basket(...items: [variant: string, quantity?: number][]) {
      let token: string | null = null
      for (const [variant, quantity = 1] of items) {
        const { started }: { started: string | null } = await run(addToBasket, { basket: token, language: 'en', variant, quantity }, VISITOR)
        token = started ?? token
      }
      return token!
    },

    view: (basket: string): Promise<BasketView> => run(getBasket, { basket, language: 'en' }, VISITOR),

    async place(basket: string, options: { payment?: string, delivery?: string, key?: string, contact?: Partial<typeof CONTACT>, expectedTotal?: number, fingerprint?: string, source?: string } = {}) {
      const view = await run(getBasket, { basket, language: 'en' }, VISITOR)
      const delivery = options.delivery ?? 'post'
      const total = view.goods.amount + (view.delivery.find(method => method.id === delivery)?.price.amount ?? 0)
      return run(placeOrder, {
        basket, language: 'fa', key: options.key ?? randomUUID(), contact: { ...CONTACT, ...options.contact }, delivery,
        payment: options.payment ?? 'zarinpal', expectedTotal: options.expectedTotal ?? total,
        fingerprint: options.fingerprint ?? view.fingerprint, source: options.source ?? null,
      }, VISITOR)
    },

    /** Starts paying. The provider's reference and the token of the return address, as the customer's browser gets them. */
    async pay(order: string) {
      const page = await startPayment(services, order)
      const { authority, callback } = bank.session(page)
      return { page, authority, token: callback.split('/').at(-1)! }
    },

    order: (number: string) => run(getOrder, { order: number }, OWNER),
    async stock(variant: string) {
      const id = parseReference('V', variant)!
      const [row] = await db.select({ stock: variants.stock }).from(variants).where(eq(variants.id, id))
      const held = await db.execute<{ held: number }>(sql`select coalesce(sum(quantity), 0)::int as held from stock_reservations where variant_id = ${id}`)
      return { stock: row!.stock, held: held.rows[0]!.held }
    },

    /** Lets time pass for one order, its payments and its jobs. */
    async later(number: string, minutes: number) {
      const by = sql.raw(`interval '${minutes} minutes'`)
      const [row] = await db.update(orders).set({ placedAt: sql`placed_at - ${by}`, holdUntil: sql`hold_until - ${by}` }).where(eq(orders.number, number)).returning()
      const tries = await db.update(payments).set({ createdAt: sql`created_at - ${by}` }).where(eq(payments.orderId, row!.id)).returning()
      for (const key of [String(row!.id), ...tries.map(item => item.id)]) {
        await db.update(jobs).set({ runAt: sql`run_at - ${by}`, createdAt: sql`created_at - ${by}` }).where(eq(jobs.key, key))
      }
    },

    /** Does everything that is due now. */
    async work() {
      for (let count = 0; await runNextJob(db, handler); count++) if (count > 50) throw new Error('The jobs never end')
    },

    async close() {
      await bank.stop()
      await pool.end()
    },
  }
}
