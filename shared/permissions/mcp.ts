import type { PermissionList } from './types'

export const mcpPermissions = {
  'mcp.manage': ['manager'],
} as const satisfies PermissionList
