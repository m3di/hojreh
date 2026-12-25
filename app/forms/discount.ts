import type { Problem } from '../utils/failure'

/** What a discount code gives and when it works, as `discounts.get` returns it. */
export interface DiscountForm {
  code: string
  kind: 'percent' | 'amount'
  /** A whole percentage, or rials. */
  value: number | null
  minimum: number | null
  startsAt: string | null
  endsAt: string | null
  totalLimit: number | null
  phoneLimit: number | null
  active: boolean
}

export const emptyDiscount = (): DiscountForm =>
  ({ code: '', kind: 'percent', value: null, minimum: null, startsAt: null, endsAt: null, totalLimit: null, phoneLimit: 1, active: true })

export function toDiscountForm(view: Omit<DiscountForm, 'minimum' | 'value'> & { minimum: number, value: number }): DiscountForm {
  const { code, kind, value, minimum, startsAt, endsAt, totalLimit, phoneLimit, active } = view
  // Nobody writes "from 0 on": it means that there is no minimum.
  return { code, kind, value, minimum: minimum || null, startsAt, endsAt, totalLimit, phoneLimit, active }
}

/** What is wrong before it is sent, by field. */
export function checkDiscount(form: DiscountForm): Record<string, Problem> {
  const isCount = (value: number | null, most: number) => value === null || (Number.isInteger(value) && value >= 1 && value <= most)
  const problems: Record<string, Problem> = {}
  if (!/^[\p{L}\p{N}_-]{3,30}$/u.test(form.code.trim())) problems.code = { key: 'panel.discounts.code.wrong' }
  if (form.kind === 'percent' ? form.value === null || !isCount(form.value, 100) : form.value === null || !isCount(form.value, Number.MAX_SAFE_INTEGER)) {
    problems.value = { key: form.kind === 'percent' ? 'panel.discounts.percent.wrong' : 'errors.issue.not_amount' }
  }
  if (Number.isNaN(form.minimum)) problems.minimum = { key: 'errors.issue.not_amount' }
  if (!isCount(form.totalLimit, 1_000_000)) problems.totalLimit = { key: 'panel.discounts.limit.wrong' }
  if (!isCount(form.phoneLimit, 1000)) problems.phoneLimit = { key: 'panel.discounts.limit.wrong' }
  if (form.startsAt && form.endsAt && new Date(form.endsAt) <= new Date(form.startsAt)) problems.endsAt = { key: 'panel.discounts.dates.wrong' }
  return problems
}

export type DiscountState = 'off' | 'later' | 'ended' | 'used-up' | 'on'

/** Whether customers can use a code now, and if not, why. */
export function discountState(row: Pick<DiscountForm, 'active' | 'startsAt' | 'endsAt' | 'totalLimit'> & { used?: number }, now = new Date()): DiscountState {
  if (!row.active) return 'off'
  if (row.endsAt && new Date(row.endsAt) <= now) return 'ended'
  if (row.totalLimit !== null && (row.used ?? 0) >= row.totalLimit) return 'used-up'
  return row.startsAt && new Date(row.startsAt) > now ? 'later' : 'on'
}
