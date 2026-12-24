/** Rules of delivery that the browser needs too, without the schema in `selling.ts`. */
export interface DeliveryRegion {
  country: string
  /** Empty for the whole country. */
  provinces: string[]
}

export const serves = (regions: DeliveryRegion[], country: string, province: string) => regions.some(
  region => region.country === country && (!region.provinces.length || region.provinces.includes(province)))

/** `goods` is what the goods cost after a discount. */
export const deliveryPrice = ({ price, freeOver }: { price: number, freeOver: number | null }, goods: number) =>
  freeOver !== null && goods >= freeOver ? 0 : price
