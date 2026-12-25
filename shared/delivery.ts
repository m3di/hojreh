import type { Money } from './money'

/** Rules of delivery that the browser needs too, without the schema in `selling.ts`. */
export interface DeliveryRegion {
  country: string
  /** Empty for the whole country. */
  provinces: string[]
}

export const serves = (regions: DeliveryRegion[], country: string, province: string) => regions.some(
  region => region.country === country && (!region.provinces.length || region.provinces.includes(province)))

/**
 * `fixed`: the shop's own price, which is part of the total. `collect`: the carrier collects its price from the customer at
 * the door (in Iran پس‌کرایه), so the shop neither knows it nor adds it up.
 */
export const PRICE_TYPES = ['fixed', 'collect'] as const

export interface DeliveryPricing {
  priceType: typeof PRICE_TYPES[number]
  /** Null when the carrier collects. */
  price: number | null
  freeOver: number | null
}

/** Never shown without looking at `collect`: an amount of 0 is only free without it. */
export type DeliveryPrice = Money & { collect?: true }

const isFree = ({ freeOver }: DeliveryPricing, goods: number) => freeOver !== null && goods >= freeOver

/** What the shop charges for the delivery. `goods` is what the goods cost after a discount. */
export const deliveryPrice = (method: DeliveryPricing, goods: number) => isFree(method, goods) ? 0 : method.price ?? 0

/** Whether the customer pays the carrier. From `freeOver` on the shop pays, also when the carrier collects below it. */
export const isCollected = (method: DeliveryPricing, goods: number) => method.priceType === 'collect' && !isFree(method, goods)

export const deliveryMoney = (amount: number, collect: boolean): DeliveryPrice => ({ amount, currency: 'IRR', ...collect && { collect } })
