import type { PermissionList } from './types'

export const ordersPermissions = {
  'orders.read': ['manager'],
  'orders.write': ['manager'],
  'customers.read': ['manager'],
  'discounts.read': ['manager'],
  'discounts.write': ['manager'],
} as const satisfies PermissionList
