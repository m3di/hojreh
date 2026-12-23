import type { PermissionList } from './types'

export const themePermissions = {
  'theme.read': ['manager', 'editor'],
  'theme.write': ['manager', 'editor'],
  'theme.publish': ['manager'],
} as const satisfies PermissionList
