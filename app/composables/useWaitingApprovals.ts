/** How many requests of agents wait for a decision, for the menu. Pages that know better set it themselves. */
export const useWaitingApprovals = () => useState('waiting-approvals', () => 0)

/** Counts again whenever the page changes. A failure leaves the last number: the menu is not the place to report it. */
export function countWaitingApprovals() {
  const waiting = useWaitingApprovals()
  const operation = useOperation()
  const staff = useStaff()
  const route = useRoute()
  const count = async () => {
    if (!staff.value?.permissions.includes('mcp.connect')) return
    const list = await operation('approvals.list', { status: 'waiting', limit: 50 }).catch(() => null)
    if (list) waiting.value = list.length
  }
  onMounted(count)
  watch(() => route.path, count)
}
