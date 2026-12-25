import { asc, eq, inArray, sql } from 'drizzle-orm'
import type { AlertKind } from '../../shared/alerts'
import { formatDate } from '../../shared/dates'
import { localizeDigits } from '../../shared/digits'
import { readDocument } from '../../shared/documents'
import type { Language } from '../../shared/languages'
import { formatMoney } from '../../shared/money'
import type { Attention, PaymentFlow } from '../../shared/orders'
import { settingsDocument } from '../../shared/settings'
import { pickTranslation } from '../../shared/translated'
import type { Translated } from '../../shared/translated'
import type { Database } from '../db/client'
import { orderItems, orders, products, settings, variants } from '../db/schema'
import type { alertRecipients, alerts } from '../db/schema'
import { sellableStock } from '../operations/catalog/stock'

type AlertRow = typeof alerts.$inferSelect
type Recipient = Pick<typeof alertRecipients.$inferSelect, 'language' | 'details'>

/** Longer lists end with how many more there are. */
const MAX_LINES = 10
const MAX_GOODS = 20
/** An alert that is older says when it happened. */
const LATE_MS = 10 * 60 * 1000

/** The words of the messages. They are sent from the server, so they are not among the texts of the pages. */
const TEXTS = {
  fa: {
    order: 'سفارش تازه: {number}',
    transfer: 'مشتری می‌گوید پول سفارش {number} را فرستاده است.',
    transferDo: 'حساب خود را ببینید و در پنل تأیید کنید.',
    money: '⚠️ سفارش {number} رسیدگی می‌خواهد',
    stock: 'این کالاها رو به پایان‌اند:',
    left: '{count} عدد مانده',
    out: 'تمام شد',
    amount: 'مبلغ: {amount}',
    count: 'تعداد کالا: {count}',
    test: 'این سفارش آزمایشی است و پول واقعی ندارد.',
    flow: { 'online': 'پرداخت: آنلاین، پرداخت شده', 'transfer': 'پرداخت: کارت به کارت یا واریز، هنوز تأیید نشده', 'on-delivery': 'پرداخت: هنگام تحویل' },
    free: 'پرداخت: لازم نیست',
    name: 'مشتری: {name}',
    city: 'شهر: {city}',
    goods: 'کالاها:',
    more: 'و {count} مورد دیگر',
    at: 'زمان: {at}',
    repeat: 'شاید این پیام را پیش‌تر هم گرفته باشید.',
    several: 'چند خبر با هم:',
    counts: { money: '⚠️ سفارش‌هایی که رسیدگی می‌خواهند: {count}', transfer: 'مشتری می‌گوید پول را فرستاده: {count}', order: 'سفارش تازه: {count}', stock: 'کالاهای رو به پایان: {count}' },
    trial: 'پیام آزمایشی از فروشگاه {shop}. خبرهای فروشگاه به همین‌جا می‌آید.',
    connected: 'این گفت‌وگو به فروشگاه {shop} وصل شد. خبرهای فروشگاه به همین‌جا می‌آید. در پنل می‌توانید آن را تغییر دهید یا قطع کنید.',
    comma: '، ',
    attention: {
      'late-payment': 'پول دیر رسید، پس از پایان سفارش. کالا هنوز بود و سفارش ادامه دارد.',
      'paid-without-stock': 'پول رسید، ولی کالا موجود نیست.',
      'paid-twice': 'مشتری دو بار پرداخت کرده است. یکی باید برگردد.',
      'refund-due': 'سفارش لغو شده و پول مشتری باید برگردد.',
      'payment-unclear': 'بانک پاسخ روشنی درباره‌ی پول نمی‌دهد.',
      'payment-open': 'پرداخت هنوز در بانک باز است.',
      'transfer-check': 'مشتری می‌گوید پول را فرستاده، ولی دیگر کالایی برایش کنار گذاشته نشده است.',
    },
  },
  en: {
    order: 'New order: {number}',
    transfer: 'The customer says the money for order {number} was sent.',
    transferDo: 'Look at your account and confirm it in the panel.',
    money: '⚠️ Order {number} needs you',
    stock: 'These products are running low:',
    left: '{count} left',
    out: 'none left',
    amount: 'Amount: {amount}',
    count: 'Items: {count}',
    test: 'This order is a test, without real money.',
    flow: { 'online': 'Payment: online, paid', 'transfer': 'Payment: bank transfer, not confirmed yet', 'on-delivery': 'Payment: on delivery' },
    free: 'Payment: not needed',
    name: 'Customer: {name}',
    city: 'City: {city}',
    goods: 'Goods:',
    more: 'and {count} more',
    at: 'Time: {at}',
    repeat: 'You may have got this message before.',
    several: 'Several alerts together:',
    counts: { money: '⚠️ Orders that need you: {count}', transfer: 'Customers who say they sent the money: {count}', order: 'New orders: {count}', stock: 'Products running low: {count}' },
    trial: 'A test message from {shop}. The shop\'s alerts arrive here.',
    connected: 'This chat is connected to {shop}. The shop\'s alerts arrive here. You can change or end this in the panel.',
    comma: ', ',
    attention: {
      'late-payment': 'The money came late, after the order had ended. The goods were still there, so the order goes on.',
      'paid-without-stock': 'The money came, but the goods are gone.',
      'paid-twice': 'The customer paid twice. One of them must go back.',
      'refund-due': 'The order is cancelled, and the customer\'s money must go back.',
      'payment-unclear': 'The bank gives no clear answer about the money.',
      'payment-open': 'The payment is still open at the bank.',
      'transfer-check': 'The customer says the money was sent, but no goods are kept for it any more.',
    },
  },
} satisfies Record<Language, { flow: Record<PaymentFlow, string>, counts: Record<AlertKind, string>, attention: Record<Attention, string>, [key: string]: unknown }>

/** Five digits or more in any script, also with what people write between them. */
const PHONE = /\p{Nd}(?:[\s().+\-\u2010-\u2015\u2212]*\p{Nd}){4,}/gu

/** The longest version that fits. The list gets shorter, never the end: the link is there. */
function fit(max: number, count: number, write: (shown: number) => string): string {
  for (let shown = count; shown > 0; shown--) {
    const text = write(shown)
    if (text.length <= max) return text
  }
  return write(0)
}

/** Puts all values in at once, so that one that contains `{count}` stays as it is. */
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole)

/**
 * Text that somebody typed, as one short line. The messenger is told to read no marks in it, but it still turns addresses, @names,
 * #tags and /commands into links by itself. An invisible character after the sign stops that, so that a "customer" cannot send a
 * link to staff in the name of the shop. The same goes for phone numbers, and for the full stops of Chinese and Japanese, which some
 * programs read as the dot in an address.
 */
export const plain = (text: string, max = 100): string => {
  const line = text.replace(/[\p{Cc}\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2069\uFEFF]+/gu, ' ').replace(/\s+/g, ' ').trim()
  const short = [...line].length > max ? `${[...line].slice(0, max - 1).join('')}…` : line
  return short.replace(PHONE, digits => digits.replace(/\p{Nd}(?!$)/gu, '$&\u2060')).replace(/[.:/@#$。．｡](?=\S)/g, '$&\u2060')
}

async function readShop(db: Database) {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1))
  return readDocument(settingsDocument, row?.doc)
}

/** The message that a chat gets when it is connected, or when somebody tries it out. */
export async function shortText(db: Database, language: Language, which: 'trial' | 'connected'): Promise<string> {
  const { name, languages } = await readShop(db)
  return fill(TEXTS[language][which], { shop: plain(pickTranslation(name, language, languages.default)) })
}

/**
 * One message for these alerts, or null when there is nothing left to say. It has the number, the amount, how many items, the kind
 * of payment and a link that only staff can open. Name, city and goods only come when the recipient has `details`. The phone number,
 * the address and the customer's own link are never even read here.
 */
export async function composeAlerts(db: Database, url: string, rows: AlertRow[], recipient: Recipient, now: Date, max = Infinity): Promise<string | null> {
  const { language } = recipient
  const texts = TEXTS[language]
  const shop = await readShop(db)
  const pick = (value: Translated, max?: number) => plain(pickTranslation(value, language, shop.languages.default), max)
  const number = (value: number) => localizeDigits(String(value), language)
  const say = (text: string, values: Record<string, string> = {}) => fill(text, values)
  const listed = (lines: string[], max: number) => lines.length > max ? [...lines.slice(0, max), say(texts.more, { count: number(lines.length - max) })] : lines

  const ids = [...new Set(rows.flatMap(row => row.data.order ?? []))]
  const found = ids.length
    ? await db.select({
        id: orders.id, number: orders.number, total: orders.total, currency: orders.currency, flow: orders.paymentFlow, test: orders.test,
        ...recipient.details && { name: orders.name, city: sql<string>`${orders.address} ->> 'city'` },
      }).from(orders).where(inArray(orders.id, ids))
    : []

  async function stockLines(refs: number[]): Promise<string[]> {
    const left = await db.select({ id: variants.id, title: products.title, stock: sellableStock.mapWith(Number) }).from(variants)
      .innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, refs)).orderBy(asc(variants.id))
    return left.map(({ title, stock }) => `- ${pick(title)}: ${stock > 0 ? say(texts.left, { count: number(stock) }) : texts.out}`)
  }

  const repeat = rows.some(row => row.maybeSent) ? [texts.repeat] : []
  if (rows.length > 1) {
    const lines = (['money', 'transfer', 'order'] as const).flatMap((kind) => {
      const numbers = [...new Set(rows.filter(row => row.kind === kind).flatMap(row => found.find(order => order.id === row.data.order)?.number ?? []))]
      if (!numbers.length) return []
      const more = numbers.length > MAX_LINES ? [say(texts.more, { count: number(numbers.length - MAX_LINES) })] : []
      return [say(texts.counts[kind], { count: number(numbers.length) }), [...numbers.slice(0, MAX_LINES), ...more].join(texts.comma)]
    })
    const goods = [...new Set(rows.filter(row => row.kind === 'stock').flatMap(row => row.data.variants ?? []))]
    if (goods.length) lines.push(say(texts.counts.stock, { count: number(goods.length) }))
    return lines.length ? [texts.several, ...lines, ...repeat, `${url}/panel${ids.length ? '/orders' : '/stock?stock=low'}`].join('\n') : null
  }

  const [row] = rows
  if (!row) return null
  const late = now.getTime() - row.at.getTime() > LATE_MS
    ? [say(texts.at, { at: formatDate(row.at, { language, calendar: shop.calendar, timeZone: shop.timeZone, time: true }) })]
    : []
  if (row.kind === 'stock') {
    const lines = await stockLines(row.data.variants ?? [])
    return lines.length ? fit(max, MAX_LINES, shown => [texts.stock, ...listed(lines, shown), ...late, ...repeat, `${url}/panel/stock?stock=low`].join('\n')) : null
  }
  const [order] = found
  if (!order) return null
  const goods = await db.select({ title: orderItems.title, options: orderItems.options, quantity: orderItems.quantity }).from(orderItems)
    .where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.position))
  const details = (shown: number) => 'city' in order && order.name && order.city
    ? [
        say(texts.name, { name: plain(order.name) }), say(texts.city, { city: plain(order.city) }), texts.goods,
        ...listed(goods.map(item => `- ${number(item.quantity)} × ${[pick(item.title), ...item.options.map(option => pick(option.label, 40))].join(texts.comma)}`), shown),
      ]
    : []
  return fit(max, MAX_GOODS, shown => [
    say(texts[row.kind], { number: order.number }),
    ...row.data.attention?.map(mark => texts.attention[mark]) ?? [],
    say(texts.amount, { amount: formatMoney({ amount: order.total, currency: order.currency }, { language, unit: shop.currency.display }) }),
    say(texts.count, { count: number(goods.reduce((sum, item) => sum + item.quantity, 0)) }),
    // About money that went wrong, the lines above say more than how it was meant to come.
    ...row.kind === 'money' ? [] : [order.total === 0 ? texts.free : texts.flow[order.flow]],
    ...row.kind === 'transfer' ? [texts.transferDo] : [],
    ...order.test ? [texts.test] : [],
    ...details(shown), ...late, ...repeat,
    `${url}/panel/orders/${order.number}`,
  ].join('\n'))
}
