import type { PanelLink } from './types'

export const mcpLinks: PanelLink[] = [
  { to: '/panel/approvals', label: 'panel.approvals.title', permission: 'mcp.connect' },
  { to: '/panel/connections', label: 'panel.connections.title', permission: 'mcp.connect' },
  { to: '/panel/activity', label: 'panel.activity.title', permission: 'audit.read' },
]
