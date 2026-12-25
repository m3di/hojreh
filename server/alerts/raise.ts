import { and, arrayOverlaps, isNull } from 'drizzle-orm'
import type { AlertKind } from '../../shared/alerts'
import { QUIET_ATTENTION } from '../../shared/orders'
import { alertRecipients } from '../db/schema'
import type { AlertData, orders } from '../db/schema'
import { enqueue } from '../jobs/queue'
import type { OperationContext } from '../operations/define'

type OrderRow = typeof orders.$inferSelect

/**
 * Notes in the transaction of an event that staff want to know about it. Only a row for a job: nothing here waits for a messenger
 * or for another order, and nothing is noted when nobody would be told.
 */
export async function raiseAlert(ctx: Pick<OperationContext, 'db' | 'now'>, kinds: AlertKind[], data: AlertData): Promise<void> {
  const [someone] = await ctx.db.select({ id: alertRecipients.id }).from(alertRecipients)
    .where(and(isNull(alertRecipients.unreachableAt), arrayOverlaps(alertRecipients.kinds, kinds))).limit(1)
  if (!someone) return
  const at = ctx.now.toISOString()
  // The same news about an order comes once a day, however often a provider changes its mind.
  const event = data.order === undefined
    ? `stock:${data.variants?.join('+')}:${at}`
    : [kinds.join('+'), data.order, ...data.attention?.length ? [data.attention.join('+'), at.slice(0, 10)] : []].join(':')
  await enqueue(ctx.db, 'alert.deliver', event, { event, kinds, data, at }, ctx.now)
}

/** What a change of an order means to staff. Called for every change, so that no place can forget it. */
export async function alertChange(ctx: Pick<OperationContext, 'db' | 'now'>, order: OrderRow, change: Partial<OrderRow>): Promise<void> {
  const attention = change.attention?.filter(mark => !order.attention.includes(mark) && !QUIET_ATTENTION.includes(mark)) ?? []
  // One that is paid online counts as an order only now. One that staff have cancelled stays cancelled, and has a mark instead.
  const goesOn = (change.fulfilment ?? order.fulfilment) !== 'cancelled'
  const isPaid = goesOn && order.paymentFlow === 'online' && change.paymentState === 'paid' && (order.paymentState === 'pending' || order.paymentState === 'void')
  const isTransferSent = order.transferReference === null && !!change.transferReference
  const kinds: AlertKind[] = [...attention.length ? ['money' as const] : [], ...isTransferSent ? ['transfer' as const] : [], ...isPaid ? ['order' as const] : []]
  if (kinds.length) await raiseAlert(ctx, kinds, { order: order.id, ...attention.length && { attention } })
}
