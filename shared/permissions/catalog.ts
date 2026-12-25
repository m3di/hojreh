import type { PermissionList } from './types'

export const catalogPermissions = {
  'catalog.read': ['manager', 'editor'],
  'catalog.write': ['manager', 'editor'],
} as const satisfies PermissionList
