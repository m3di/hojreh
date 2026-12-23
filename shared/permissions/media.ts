import type { PermissionList } from './types'

export const mediaPermissions = {
  'media.write': ['manager', 'editor'],
} as const satisfies PermissionList
