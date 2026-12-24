import type { OperationOutput } from '~~/server/operations'

type Waiting = OperationOutput<'orders.count-waiting'>

/** How many orders wait for something, for the menu. Null until counted, and for staff who do not see orders. */
export const useWaitingOrders = () => useState<Waiting | null>('waiting-orders', () => null)

/** Counts now. A failure leaves the last numbers: the menu is not the place to report it. */
export function useCountOrders() {
  const waiting = useWaitingOrders()
  const operation = useOperation()
  const can = useCan()
  return async () => {
    if (!can('orders.read')) return
    waiting.value = await operation('orders.count-waiting', {}).catch(() => waiting.value)
  }
}

/** Counts again whenever the page changes or comes back into view: orders arrive while a phone lies on the table. */
export function countWaitingOrders() {
  const count = useCountOrders()
  const route = useRoute()
  const look = () => { if (document.visibilityState === 'visible') void count() }
  onMounted(() => {
    void count()
    document.addEventListener('visibilitychange', look)
  })
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', look))
  watch(() => route.path, count)
}
