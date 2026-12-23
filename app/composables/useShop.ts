import type { OperationOutput } from '~~/server/operations'

export type ShopData = OperationOutput<'storefront.get-shop'>

/** Public settings and the live theme's style and variants, the same on the server and in the browser. */
export function useShop() {
  return useState<ShopData>('shop')
}
