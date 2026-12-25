import type { PermissionList } from './types'

export const corePermissions = {
  'settings.read': ['manager', 'editor'],
  'settings.write': ['manager'],
  'audit.read': ['manager'],
  'drivers.manage': [],
  /** One's own name, password and sessions. */
  'account.manage': ['manager', 'editor'],
  'staff.manage': [],
} as const satisfies PermissionList
