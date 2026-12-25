import type { DeliveryPricing } from '#shared/delivery'
import type { DeliveryMethod, Selling } from '#shared/selling'
import type { Translated } from '#shared/translated'
import type { Problem } from '../utils/failure'

/** One way to deliver, as the form holds it. `area` tells "the whole country" from "chosen provinces, none chosen yet". */
export interface DeliveryForm {
  id: string
  name: Translated
  description: Translated
  priceType: DeliveryPricing['priceType']
  price: number | null
  freeOver: number | null
  area: 'all' | 'some' | 'none'
  provinces: string[]
  /** Other countries, which only an agent sets up. They stay as they are. */
  others: DeliveryMethod['regions']
  active: boolean
}

type Numbers<Group> = { [Key in keyof Group]: number | null }
export interface SellingForm {
  ordering: { open: boolean, message: Translated }
  limits: Numbers<Selling['limits']>
  hold: Numbers<Selling['hold']>
  workingDays: Selling['workingDays']
  delivery: DeliveryForm[]
}

const HOME = 'IR'

export function toSellingForm({ ordering, limits, hold, workingDays, delivery }: Selling): SellingForm {
  return {
    ordering, limits: { ...limits }, hold: { ...hold }, workingDays,
    delivery: delivery.map(({ regions, ...method }) => {
      const home = regions.filter(({ country }) => country === HOME)
      const area = !home.length ? 'none' : home.some(({ provinces }) => !provinces.length) ? 'all' : 'some'
      return { ...method, area, provinces: area === 'some' ? home.flatMap(({ provinces }) => provinces) : [], others: regions.filter(({ country }) => country !== HOME) }
    }),
  }
}

export const toDelivery = (list: DeliveryForm[]) => list.map(({ area, provinces, others, ...method }) => ({
  ...method,
  price: method.priceType === 'collect' ? null : method.price,
  name: filled(method.name),
  description: filled(method.description),
  regions: [...area === 'none' ? [] : [{ country: HOME, provinces: area === 'some' ? provinces : [] }], ...others],
}))

const filled = (text: Translated): Translated => Object.fromEntries(Object.entries(text).filter(([, value]) => value?.trim()))

/** A new way to deliver. Its id is only for the shop itself, so nobody is asked for one. */
export function newDelivery(id: string, taken: string[], values: Partial<DeliveryForm> = {}): DeliveryForm {
  let free = id
  for (let count = 2; taken.includes(free); count++) free = `${id}-${count}`
  return { id: free, name: {}, description: {}, priceType: 'fixed', price: null, freeOver: null, area: 'all', provinces: [], others: [], active: true, ...values }
}

/** The smallest and largest number of each field. The server has the same limits. */
const RANGES = {
  'limits.minimum': [0, 10_000_000_000_000],
  'limits.perItem': [1, 1000],
  'limits.openPerPhone': [0, 100],
  'limits.unpaidPerAddress': [0, 10_000],
  'hold.onlineMinutes': [15, 180],
  'hold.transferHours': [1, 168],
  'hold.checkDays': [1, 14],
} as const

export function checkSelling(form: SellingForm): Record<string, Problem> {
  const problems: Record<string, Problem> = {}
  for (const [path, [least, most]] of Object.entries(RANGES)) {
    const [group, key] = path.split('.') as ['limits', 'minimum']
    const value: number | null = form[group][key]
    if (value === null || !Number.isInteger(value)) problems[path] = { key: 'errors.fault.required' }
    else if (value < least) problems[path] = { key: 'errors.fault.too_small', values: { limit: least } }
    else if (value > most) problems[path] = { key: 'errors.fault.too_big', values: { limit: most } }
  }
  if (!form.workingDays.length) problems.workingDays = { key: 'panel.selling.days.wrong' }
  form.delivery.forEach((method, index) => {
    const at = `delivery.${index}`
    if (!Object.keys(filled(method.name)).length) problems[`${at}.name`] = { key: 'errors.fault.required' }
    if (method.priceType === 'collect') { /* The carrier's price, which nobody enters. */ }
    else if (method.price === null) problems[`${at}.price`] = { key: 'panel.selling.price.needed' }
    else if (Number.isNaN(method.price)) problems[`${at}.price`] = { key: 'errors.issue.not_amount' }
    if (Number.isNaN(method.freeOver)) problems[`${at}.freeOver`] = { key: 'errors.issue.not_amount' }
    if (method.area === 'some' && !method.provinces.length) problems[`${at}.provinces`] = { key: 'panel.selling.provinces.needed' }
    if (method.area === 'none' && !method.others.length) problems[`${at}.provinces`] = { key: 'panel.selling.provinces.needed' }
  })
  return problems
}
