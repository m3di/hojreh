import { categoryOperations } from './categories'
import { demoOperations } from './demo'
import { priceOperations } from './prices'
import { productOperations } from './products'
import { stockOperations } from './stock'
import { catalogStorefrontOperations } from './storefront'
import { variantOperations } from './variants'

export const catalogOperations = [
  ...categoryOperations,
  ...productOperations,
  ...variantOperations,
  ...stockOperations,
  ...priceOperations,
  ...demoOperations,
  ...catalogStorefrontOperations,
] as const
