import type { PermissionList } from './types'

export const mcpPermissions = {
  /** Connect one's own agents, and see what they asked for. Every connection has it. */
  'mcp.connect': ['manager', 'editor'],
  /** See and end everyone's connections. */
  'mcp.manage': ['manager'],
} as const satisfies PermissionList
