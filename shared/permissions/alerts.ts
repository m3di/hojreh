import type { PermissionList } from './types'

export const alertsPermissions = {
  'alerts.read': ['manager'],
  /** Say who gets which messages. The bot itself is set up with `drivers.manage`. */
  'alerts.write': ['manager'],
} as const satisfies PermissionList
