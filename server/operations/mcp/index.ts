import { approve, getApproval, listApprovals, reject } from './approvals'
import { createAccessToken, listConnections, revokeConnection } from './connections'

export const mcpOperations = [
  listConnections, revokeConnection, createAccessToken, listApprovals, getApproval, approve, reject,
] as const
