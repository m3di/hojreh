import type { PermissionList } from './types'

export const corePermissions = {
  'settings.read': ['manager', 'editor'],
  'settings.write': ['manager'],
  'audit.read': ['manager'],
  'drivers.manage': [],
  'staff.manage': [],
} as const satisfies PermissionList
