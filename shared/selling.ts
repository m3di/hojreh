import { z } from 'zod'
import { PRICE_TYPES } from './delivery'
import type { DocumentDefinition } from './documents'
import { COUNTRY_CODE, PROVINCES } from './regions'
import { translatedText } from './translated'

/** Far above any order, and small enough that sums stay safe integers. */
export const MAX_AMOUNT = 10_000_000_000_000

export const WEEKDAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const

const amount = z.int().min(0).max(MAX_AMOUNT)

const region = z.strictObject({
  country: z.string().trim().toUpperCase().regex(COUNTRY_CODE, 'Use a two-letter country code such as IR'),
  provinces: z.array(z.string().max(80)).max(100).default([])
    .describe('Ids such as "tehran" for Iran. Empty for the whole country'),
}).superRefine(({ country, provinces }, ctx) => {
  if (!provinces.length) return
  const known = PROVINCES[country]?.map(item => item.id)
  if (!known) return ctx.addIssue({ code: 'custom', path: ['provinces'], message: `There is no list of provinces for ${country}, so it can only be served whole` })
  const strange = provinces.filter(id => !known.includes(id))
  if (strange.length) ctx.addIssue({ code: 'custom', path: ['provinces'], message: `Unknown: ${strange.join(', ')}. Use: ${known.join(', ')}` })
})

export const deliveryMethod = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use lowercase English letters, digits and dashes').describe('Stable name such as "post"'),
  name: translatedText(80).refine(value => Object.values(value).some(Boolean), 'Needs a name in at least one language'),
  description: translatedText(200).default({}).describe('Such as "2 to 4 working days"'),
  priceType: z.enum(PRICE_TYPES).default('fixed').describe('fixed: price is added to the order. collect: the carrier collects its own price from the customer at the door (پس‌کرایه). '
    + 'Customers are told so, and it is never part of the total. Leave price out then. Never use price 0 for it: that says free'),
  price: amount.nullable().default(null).describe('Whole rials. 0 is free'),
  freeOver: amount.nullable().default(null).describe('Free when the goods, after a discount, cost at least this many rials. Null for never'),
  regions: z.array(region).min(1).max(50).default([{ country: 'IR', provinces: [] }]),
  active: z.boolean().default(true),
}).superRefine(({ priceType, price }, ctx) => {
  if (priceType === 'fixed' && price === null) ctx.addIssue({ code: 'custom', path: ['price'], message: 'Needs a price in rials, or priceType "collect" when the carrier collects it at the door' })
  if (priceType === 'collect' && price !== null) ctx.addIssue({ code: 'custom', path: ['price'], message: 'Leave the price out: the carrier collects it, and the shop does not add it up' })
})

export type DeliveryMethod = z.output<typeof deliveryMethod>

/** How the shop sells: whether it takes orders, limits and delivery. All of it may be shown to visitors. */
export const sellingSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  ordering: z.strictObject({
    open: z.boolean().default(true).describe('false pauses ordering for the whole shop. Visitors can still look around'),
    message: translatedText(300).default({}).describe('Shown to visitors while ordering is paused, such as when it starts again'),
  }).prefault({}),
  limits: z.strictObject({
    minimum: amount.default(0).describe('Goods must cost at least this many rials before a discount'),
    perItem: z.int().min(1).max(1000).default(10).describe('The most of one variant in an order'),
    openPerPhone: z.int().min(0).max(100).default(3).describe('Unpaid orders that one phone number can have open at a time. 0 for no limit'),
    unpaidPerAddress: z.int().min(0).max(10_000).default(30)
      .describe('Orders without payment from one internet address within 24 hours, not counting those to be paid on delivery. Mobile carriers share addresses between many phones, so raise it when customers are refused. 0 for no limit'),
  }).prefault({}),
  hold: z.strictObject({
    onlineMinutes: z.int().min(15).max(180).default(30).describe('How long goods are held for an online payment'),
    transferHours: z.int().min(1).max(168).default(24).describe('How long goods are held until the customer enters the reference of a bank transfer'),
    checkDays: z.int().min(1).max(14).default(3).describe('Working days that goods are held after that, for staff to look for the money. Then the goods are released and the order is marked'),
  }).prefault({}),
  workingDays: z.array(z.enum(WEEKDAYS)).min(1).max(7).default(['sat', 'sun', 'mon', 'tue', 'wed', 'thu'])
    .describe('Days on which staff look for transfers. Without Friday unless changed'),
  delivery: z.array(deliveryMethod).max(20).default([])
    .refine(list => new Set(list.map(item => item.id)).size === list.length, 'Two delivery methods have the same id')
    .describe('Ways to deliver, in display order. Replaces the whole list. Nobody can order while there is none'),
})

export type Selling = z.output<typeof sellingSchema>

export const sellingDocument: DocumentDefinition<typeof sellingSchema> = {
  name: 'selling settings', version: 1, schema: sellingSchema, migrations: {},
}

/** The same time of day after a number of working days, by the shop's calendar. */
export function afterWorkingDays(from: Date, days: number, workingDays: readonly string[], timeZone: string): Date {
  const format = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone })
  let at = from
  for (let left = days; left > 0;) {
    at = new Date(at.getTime() + 24 * 60 * 60 * 1000)
    if (workingDays.includes(format.format(at).toLowerCase())) left--
  }
  return at
}
