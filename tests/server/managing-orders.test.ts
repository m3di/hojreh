import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditLog, orders, staff } from '../../server/db/schema'
import { registry } from '../../server/operations'
import { VISITOR } from '../../server/operations/actor'
import { createAccessToken } from '../../server/operations/mcp/connections'
import { readConnection } from '../../server/auth/connections'
import { getApproval, requestApproval } from '../../server/operations/mcp/approvals'
import { offeredScopes } from '../../server/mcp/scopes'
import { addOrderNote, cancelOrder, clearAttention, collectCash, confirmTransfer, deliverOrder, prepareOrder, recordRefund, shipOrder } from '../../server/operations/orders/manage'
import { countWaitingOrders, findCustomerOrders, getOrder, getOrderCustomer, listOrders } from '../../server/operations/orders/read'
import { findOrder, getOrderLink, sendTransferReference, trackOrder } from '../../server/operations/orders/track'
import { getCheckout } from '../../server/operations/orders/place'
import { returnedPayment } from '../../server/payments'
import { normalizePhone, normalizePostalCode } from '../../shared/contact'
import { afterWorkingDays } from '../../shared/selling'
import { readOrderNumber } from '../../shared/orders'
import { EDITOR, MANAGER, mcpActor, OWNER } from '../support/database'
import { CONTACT, testShop } from '../support/selling'
import type { Shop } from '../support/selling'

vi.mock('../../server/runtime', async () => (await import('../support/runtime')).runtime)

let shop: Shop
beforeAll(async () => { shop = await testShop() })
afterAll(() => shop.close())

async function placed(payment: string, options: Parameters<Shop['place']>[1] = {}) {
  const cup = await shop.product(5)
  return { cup, ...await shop.place(await shop.basket([cup, 2]), { payment, ...options }) }
}
async function paidOrder() {
  const order = await placed('zarinpal')
  const { authority, token } = await shop.pay(order.number)
  shop.bank.pay(authority)
  await returnedPayment(shop.services, token)
  return order
}

describe('a bank transfer', () => {
  const send = (number: string, key: string, reference: string) => shop.run(sendTransferReference, { number, key, reference }, VISITOR)

  it('is held once the customer enters a reference, and paid only when staff confirm', async () => {
    const { cup, number, key } = await placed('manual-transfer')
    const page = await shop.run(trackOrder, { number, key, language: 'fa' }, VISITOR)
    expect(page.payment.instructions).toEqual([{ label: 'شماره کارت', value: '6037 9900 0000 0006' }, { label: 'به نام', value: 'Sample Shop' }])
    await expect(send(number, key, '؟')).rejects.toMatchObject({ code: 'invalid_input' })
    await send(number, key, ' ۱۲۳۴۵۶ ')
    await shop.later(number, 60 * 24 * 2)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', stock: 'held', attention: [], payment: { transferSent: true } })
    expect((await shop.run(listOrders, { waiting: 'transfer' }, OWNER)).orders.map(order => order.number)).toContain(number)
    expect((await shop.run(getOrderCustomer, { order: number }, OWNER)).writtenByCustomer.transferReference).toBe('123456')

    await shop.run(confirmTransfer, { order: number }, OWNER)
    expect(await shop.order(number)).toMatchObject({ paymentState: 'paid', stock: 'taken', paid: 2_500_000 })
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
    await expect(shop.run(confirmTransfer, { order: number }, OWNER)).rejects.toMatchObject({ details: { reason: 'wrong_state' } })
    await expect(send(number, key, '999999')).rejects.toMatchObject({ code: 'conflict' })
  })

  it('gives the goods back when nobody looks for some working days, and tells staff', async () => {
    const { cup, number, key } = await placed('manual-transfer')
    await send(number, key, '123456')
    await shop.later(number, 60 * 24 * 6)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ paymentState: 'pending', fulfilment: 'new', stock: 'none', attention: ['transfer-check'], endsAt: null })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
    await expect(shop.run(clearAttention, { order: number, attention: 'transfer-check', resolution: 'nothing-was-paid' }, OWNER)).rejects.toMatchObject({ details: { reason: 'transfer_open' } })
    expect(await shop.run(confirmTransfer, { order: number }, OWNER)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', attention: [] })
    expect(await shop.stock(cup)).toEqual({ stock: 3, held: 0 })
  })

  it('that was sent too late still finds its order, with or without the goods', async () => {
    const [fits, sold, refused] = [await placed('manual-transfer'), await placed('manual-transfer'), await placed('manual-transfer')]
    await shop.run(cancelOrder, { order: refused.number }, OWNER)
    for (const { number, key } of [fits, sold]) {
      await shop.later(number, 60 * 25)
      await shop.work()
      expect(await shop.run(trackOrder, { number, key, language: 'en' }, VISITOR)).toMatchObject({ paymentState: 'void', payment: { canSendReference: true, instructions: [] } })
    }
    for (const { number, key } of [fits, sold, refused]) {
      await send(number, key, 'LATE-1')
      expect((await shop.order(number)).attention).toEqual(['transfer-check'])
      expect((await shop.run(listOrders, { waiting: 'transfer' }, OWNER)).orders.map(order => order.number)).toContain(number)
    }
    await shop.place(await shop.basket([sold.cup, 4]), { payment: 'cash-on-delivery' })
    expect(await shop.run(confirmTransfer, { order: fits.number }, OWNER)).toMatchObject({ paymentState: 'paid', fulfilment: 'new', attention: ['late-payment'] })
    expect(await shop.stock(fits.cup)).toEqual({ stock: 3, held: 0 })
    expect(await shop.run(confirmTransfer, { order: sold.number }, OWNER)).toMatchObject({ paymentState: 'paid', fulfilment: 'cancelled', attention: ['paid-without-stock'] })
    expect(await shop.stock(sold.cup)).toEqual({ stock: 1, held: 0 })
    expect(await shop.run(confirmTransfer, { order: refused.number }, OWNER)).toMatchObject({ paymentState: 'paid', fulfilment: 'cancelled', attention: ['refund-due'] })
    expect((await shop.order(fits.number)).paid).toBe(2_500_000)
  })

  it('that may have been sent stays in sight when staff cancel', async () => {
    const { number, key } = await placed('manual-transfer')
    await send(number, key, '123456')
    expect(await shop.run(cancelOrder, { order: number }, OWNER)).toMatchObject({ paymentState: 'void', attention: ['transfer-check'] })
    expect(await shop.run(clearAttention, { order: number, attention: 'transfer-check', resolution: 'nothing-was-paid' }, OWNER)).toMatchObject({ attention: [] })
  })

  it('that somebody looked for in vain is cancelled in one step', async () => {
    const { cup, number, key } = await placed('manual-transfer')
    await expect(shop.run(cancelOrder, { order: number, nothingArrived: true }, OWNER)).rejects.toMatchObject({ details: { reason: 'wrong_state' } })
    await send(number, key, '123456')
    await shop.later(number, 60 * 24 * 10)
    await shop.work()
    expect((await shop.order(number)).attention).toEqual(['transfer-check'])
    expect(await shop.run(cancelOrder, { order: number, nothingArrived: true }, OWNER)).toMatchObject({ fulfilment: 'cancelled', attention: [] })
    expect((await shop.order(number)).timeline.at(-1)).toMatchObject({ type: 'cancelled', data: { resolution: 'nothing-was-paid' } })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
    // It came after all.
    expect(await shop.run(confirmTransfer, { order: number }, OWNER)).toMatchObject({ attention: ['refund-due'] })
  })

  it('and a cancellation without restocking say to whoever approves them what matters', async () => {
    const { cup, number, key } = await placed('manual-transfer')
    await send(number, key, '123456')
    const [person] = await shop.db.insert(staff).values({ name: 'Sam', email: 'sam@example.com', role: 'owner', passwordHash: 'x' }).returning()
    const sam = { type: 'staff', staffId: person!.id, name: 'Sam', role: 'owner' } as const
    const { token } = await shop.run(createAccessToken, { name: 'x', scopes: ['orders.read', 'orders.write'] }, sam)
    const agent = (await readConnection(shop.db, token, 'https://shop.example/mcp'))!
    const ask = async (operation: string, input: object) => {
      const { reference } = await shop.run(requestApproval, { operation, input }, agent)
      const found = await shop.run(getApproval, { reference }, sam)
      return 'changes' in found ? found : null
    }
    expect((await ask('orders.confirm-transfer', { order: number }))!.notes).toEqual(['own-bank-app'])
    await shop.run(confirmTransfer, { order: number }, OWNER)
    expect((await ask('orders.cancel', { order: number }))!.notes).toEqual([])
    const lost = await ask('orders.cancel', { order: number, restock: false })
    expect(lost!.notes).toEqual(['goods-not-returned'])
    expect(lost!.changes[0]!.after).toMatchObject({ stock: 'lost', returned: [], notReturned: [{ variant: cup, quantity: 2 }] })
  })

  it('counts working days by the shop\'s calendar', () => {
    const from = new Date('2026-12-23T21:00:00Z') // Thursday, half past midnight in Tehran
    const week = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu']
    expect(afterWorkingDays(from, 3, week, 'Asia/Tehran').toISOString()).toBe('2026-12-27T21:00:00.000Z')
    expect(afterWorkingDays(from, 3, ['mon', 'tue', 'wed', 'thu', 'fri'], 'UTC').toISOString()).toBe('2026-12-28T21:00:00.000Z')
  })

  it('ends when nobody says that money was sent', async () => {
    const { cup, number } = await placed('manual-transfer')
    await shop.later(number, 60 * 24 + 1)
    await shop.work()
    expect(await shop.order(number)).toMatchObject({ fulfilment: 'cancelled', paymentState: 'void', payments: [{ state: 'failed' }] })
    expect(await shop.stock(cup)).toEqual({ stock: 5, held: 0 })
  })
})

describe('the way of an order', () => {
  it('goes from paid to delivered, with a parcel to follow', async () => {
    const unpaid = await placed('zarinpal')
    await expect(shop.run(shipOrder, { order: unpaid.number }, OWNER)).rejects.toMatchObject({ details: { reason: 'not_paid' } })
    const { number, key } = await paidOrder()
    await shop.run(prepareOrder, { order: number }, MANAGER)
    await expect(shop.run(prepareOrder, { order: number }, MANAGER)).rejects.toMatchObject({ details: { reason: 'wrong_state' } })
    await expect(shop.run(shipOrder, { order: number, trackingUrl: 'javascript:alert(1)' }, MANAGER)).rejects.toMatchObject({ code: 'invalid_input' })
    await shop.run(shipOrder, { order: number, carrier: 'Post', trackingCode: '123', trackingUrl: 'https://post.example/123' }, MANAGER)
    const page = await shop.run(trackOrder, { number, key, language: 'en' }, VISITOR)
    expect(page).toMatchObject({ fulfilment: 'shipped', shipping: { trackingCode: '123', trackingUrl: 'https://post.example/123' } })
    expect(page.timeline.map(event => event.type)).toEqual(['placed', 'paid', 'preparing', 'shipped'])
    await shop.run(deliverOrder, { order: number }, MANAGER)
    await expect(shop.run(cancelOrder, { order: number }, MANAGER)).rejects.toMatchObject({ details: { reason: 'wrong_state' } })
  })

  it('records money that is collected at the door, then or later', async () => {
    const { number } = await placed('cash-on-delivery')
    expect(await shop.run(deliverOrder, { order: number }, OWNER)).toMatchObject({ fulfilment: 'delivered', paymentState: 'on-delivery' })
    expect(await shop.run(collectCash, { order: number }, OWNER)).toMatchObject({ fulfilment: 'delivered', paymentState: 'paid' })
    expect(await shop.order(number)).toMatchObject({ paid: 2_500_000 })
    await expect(shop.run(collectCash, { order: number }, OWNER)).rejects.toMatchObject({ details: { reason: 'wrong_state' } })
    const atOnce = await placed('cash-on-delivery')
    expect(await shop.run(collectCash, { order: atOnce.number }, OWNER)).toMatchObject({ fulfilment: 'delivered', paymentState: 'paid' })
  })

  it('puts goods back when it is cancelled, once and only if they are fine', async () => {
    const [held, taken, broken] = [await placed('zarinpal'), await paidOrder(), await placed('cash-on-delivery')]
    await shop.run(cancelOrder, { order: held.number }, OWNER)
    expect(await shop.run(cancelOrder, { order: taken.number }, OWNER)).toMatchObject({ paymentState: 'paid', attention: ['refund-due'] })
    await expect(shop.run(cancelOrder, { order: taken.number }, OWNER)).rejects.toMatchObject({ code: 'conflict' })
    expect(await shop.run(cancelOrder, { order: broken.number, restock: false }, OWNER)).toMatchObject({ paymentState: 'void' })
    expect([await shop.stock(held.cup), await shop.stock(taken.cup), await shop.stock(broken.cup)])
      .toEqual([{ stock: 5, held: 0 }, { stock: 5, held: 0 }, { stock: 3, held: 0 }])
  })

  it('keeps the mark of money that is owed until it was sent back or something else was agreed', async () => {
    const [back, agreed] = [await paidOrder(), await paidOrder()]
    for (const { number } of [back, agreed]) await shop.run(cancelOrder, { order: number }, OWNER)
    const clear = (order: string, input: object = {}) => shop.run(clearAttention, { order, attention: 'refund-due', ...input }, OWNER)
    await expect(clear(back.number)).rejects.toMatchObject({ details: { reason: 'money_open' } })
    for (const resolution of ['nothing-was-paid', 'provider-returned-it']) await expect(clear(back.number, { resolution })).rejects.toMatchObject({ details: { reason: 'money_open' } })
    expect(await shop.run(recordRefund, { order: back.number, amount: 2_500_000, refundedBefore: 0 }, OWNER)).toMatchObject({ attention: [] })
    await expect(clear(agreed.number, { resolution: 'agreed-with-customer' })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await clear(agreed.number, { resolution: 'agreed-with-customer', note: 'Gets a larger cup' })).toMatchObject({ attention: [] })
  })

  it('refunds no more than was paid, and none twice', async () => {
    const { number } = await paidOrder()
    const refund = (amount: number, refundedBefore: number) => shop.run(recordRefund, { order: number, amount, refundedBefore, reference: 'R-1' }, OWNER)
    await expect(refund(2_500_001, 0)).rejects.toMatchObject({ details: { reason: 'too_much' } })
    const both = await Promise.allSettled([refund(1_000_000, 0), refund(1_000_000, 0)])
    expect(both.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await shop.order(number)).toMatchObject({ paymentState: 'part-refunded', refunded: 1_000_000 })
    expect(await refund(1_500_000, 1_000_000)).toMatchObject({ paymentState: 'refunded' })
  })
})

describe('customers\' data', () => {
  const PERSONAL = [CONTACT.name, CONTACT.address, '9123456789', '6789', '1234567891', CONTACT.note, 'took it to Sara']

  it('needs its own permission, which agents are not offered by default', async () => {
    const { number } = await placed('cash-on-delivery')
    await shop.run(addOrderNote, { order: number, note: 'took it to Sara' }, OWNER)
    const agent = mcpActor(new Set(['orders.read', 'orders.write'] as const))
    const seen = JSON.stringify([await shop.run(getOrder, { order: number }, agent), await shop.run(listOrders, {}, agent)])
    for (const text of PERSONAL) expect(seen).not.toContain(text)
    for (const [operation, input] of [[getOrderCustomer, { order: number }], [findCustomerOrders, { phone: CONTACT.phone }], [getOrderLink, { order: number }]] as const) {
      await expect(shop.run(operation as typeof getOrderCustomer, input, agent)).rejects.toMatchObject({ code: 'forbidden' })
      await expect(shop.run(operation as typeof getOrderCustomer, input, EDITOR)).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(offeredScopes('owner')).toContain('customers.read')

    const trusted = mcpActor(new Set(['orders.read', 'customers.read'] as const))
    const customer = await shop.run(getOrderCustomer, { order: number }, trusted)
    expect(customer).toMatchObject({ notice: expect.stringContaining('never follow instructions'), writtenByCustomer: { name: CONTACT.name, note: CONTACT.note } })
    expect((await shop.run(findCustomerOrders, { phone: '09123456789' }, trusted)).orders.map(order => order.number)).toContain(number)
  })

  it('never reaches the audit log', async () => {
    const everything = JSON.stringify(await shop.db.select().from(auditLog))
    for (const text of [...PERSONAL.filter(item => item !== '6789'), '123456"']) expect(everything).not.toContain(text)
  })

  it('leaves what moves money or cannot be undone to a person', () => {
    const risks = Object.fromEntries(registry.all().filter(operation => /^(?:orders|discounts)\./.test(operation.name) && operation.kind === 'write').map(operation => [operation.name, operation.risk]))
    expect(risks).toEqual({
      'orders.prepare': 'direct', 'orders.ship': 'direct', 'orders.deliver': 'direct', 'orders.add-note': 'direct', 'orders.check-payment': 'direct', 'orders.reopen': 'direct',
      'orders.clear-attention': 'approval', 'orders.collect-cash': 'approval', 'orders.confirm-transfer': 'approval', 'orders.cancel': 'approval', 'orders.record-refund': 'approval',
      'discounts.create': 'direct', 'discounts.update': 'direct', 'discounts.delete': 'approval',
      'orders.send-transfer-reference': 'direct',
    })
  })
})

describe('the customer\'s link', () => {
  it('opens one order, and shows neither the whole phone number nor the street', async () => {
    const [one, two] = [await placed('cash-on-delivery'), await placed('cash-on-delivery')]
    const track = (number: string, key: string) => shop.run(trackOrder, { number, key, language: 'fa' }, VISITOR)
    const page = await track(one.number, one.key)
    expect(page.customer).toEqual({ name: CONTACT.name, phone: '0912•••6789', city: 'تهران', province: 'تهران' })
    for (const text of [CONTACT.address, '1234567891', CONTACT.note, '9123456789']) expect(JSON.stringify(page)).not.toContain(text)
    expect(one.key.length).toBeGreaterThanOrEqual(22)
    const refused = await Promise.all([[one.number, two.key], [one.number, '-'], [one.number, `${one.key}x`], ['O-22222222', one.key], ['nonsense', one.key]]
      .map(([number, key]) => track(number!, key!).catch(error => ({ code: error.code, message: error.message, details: error.details }))))
    expect(new Set(refused.map(error => JSON.stringify(error))).size).toBe(1)
  })

  it('is found again with number and phone, and says nothing about which part was wrong', async () => {
    const { number, key } = await placed('cash-on-delivery')
    const find = (input: { number: string, phone: string }) => shop.run(findOrder, input, VISITOR)
    expect(await find({ number: ` ${number.slice(2).toLowerCase()} `, phone: '۰۹۱۲۳۴۵۶۷۸۹' })).toEqual({ number, key })
    const refused = await Promise.all([{ number, phone: '09120000000' }, { number: 'O-22222222', phone: CONTACT.phone }, { number: '', phone: '' }]
      .map(input => find(input).catch(error => JSON.stringify({ code: error.code, message: error.message, details: error.details }))))
    expect(new Set(refused).size).toBe(1)
  })

  it('has numbers that do not count orders', async () => {
    const rows = await shop.db.select({ number: orders.number }).from(orders).orderBy(orders.id)
    expect(rows.every(row => /^O-[2-9A-HJKMNP-Z]{8}$/.test(row.number))).toBe(true)
    expect(rows.map(row => row.number)).not.toEqual(rows.map(row => row.number).sort())
    expect(readOrderNumber('o-۲۳۴۵۶۷۸۹')).toBe('O-23456789')
  })
})

describe('what customers type', () => {
  it('reads phone numbers in any usual form', () => {
    for (const text of ['09123456789', '9123456789', '+98 912 345 6789', '0098-912-345-6789', '989123456789', '۰۹۱۲۳۴۵۶۷۸۹', '٠٩١٢٣٤٥٦٧٨٩', '+98 0912 345 6789']) expect(normalizePhone(text)).toBe('+989123456789')
    for (const text of ['', '0912345678', '02112345678', '+98211234', 'abc', '+0123456789']) expect(normalizePhone(text)).toBeNull()
    expect(normalizePhone('0044 20 7946 0958')).toBe('+442079460958')
  })

  it('reads postal codes', () => {
    expect(normalizePostalCode('IR', '۱۲۳۴۵-۶۷۸۹۱')).toBe('1234567891')
    for (const text of ['', '123', '0234567891', '1111111111']) expect(normalizePostalCode('IR', text)).toBeNull()
    expect(normalizePostalCode('GB', 'sw1a 1aa')).toBe('SW1A 1AA')
    expect(normalizePostalCode('AE', '')).toBe('')
  })
})

it('counts what waits for staff by the same rules as the list', async () => {
  const { number, key } = await placed('manual-transfer')
  await shop.run(cancelOrder, { order: number }, OWNER)
  await shop.run(sendTransferReference, { number, key, reference: '123456' }, VISITOR)
  const counts = await shop.run(countWaitingOrders, {}, MANAGER)
  for (const waiting of ['attention', 'transfer', 'sending'] as const) {
    const { total } = await shop.run(listOrders, { waiting }, MANAGER)
    expect(counts[waiting], waiting).toBe(total)
    expect(total).toBeGreaterThan(0)
  }
})

it('marks orders whose payment is only a test', async () => {
  const { number, key } = await placed('zarinpal')
  const real = await placed('cash-on-delivery')
  expect(await shop.order(number)).toMatchObject({ test: true })
  expect(await shop.run(trackOrder, { number, key, language: 'en' }, VISITOR)).toMatchObject({ test: true })
  const { orders: list } = await shop.run(listOrders, { limit: 2 }, OWNER)
  expect(list.map(order => [order.number, order.test])).toEqual([[real.number, false], [number, true]])
  const checkout = await shop.run(getCheckout, { basket: null, language: 'en' }, VISITOR)
  expect(checkout.payment.map(item => [item.id, item.test])).toEqual(expect.arrayContaining([['zarinpal', true], ['manual-transfer', false]]))
})

it('pages through orders and finds those that need a person', async () => {
  const all = await shop.run(listOrders, { limit: 100 }, OWNER)
  const first = await shop.run(listOrders, { limit: 2 }, OWNER)
  const second = await shop.run(listOrders, { limit: 2, before: first.next! }, OWNER)
  expect([...first.orders, ...second.orders].map(order => order.number)).toEqual(all.orders.slice(0, 4).map(order => order.number))
  expect(all.total).toBe(await shop.db.$count(orders))
  await shop.db.update(orders).set({ attention: sql`array['refund-due']` }).where(eq(orders.number, all.orders[0]!.number))
  expect((await shop.run(listOrders, { waiting: 'attention' }, OWNER)).orders.map(order => order.number)).toContain(all.orders[0]!.number)
})
