import type { PermissionList } from './types'

export const mediaPermissions = {
  'media.read': ['manager', 'editor'],
  'media.write': ['manager', 'editor'],
} as const satisfies PermissionList
