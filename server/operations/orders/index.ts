import { basketOperations } from './basket'
import { discountOperations } from './discounts'
import { orderWriteOperations } from './manage'
import { checkoutOperations } from './place'
import { orderReadOperations } from './read'
import { orderCustomerOperations } from './track'

export const ordersOperations = [
  ...basketOperations, ...checkoutOperations, ...orderCustomerOperations, ...orderReadOperations, ...orderWriteOperations, ...discountOperations,
] as const
