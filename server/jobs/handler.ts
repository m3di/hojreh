import type { AlertServices } from '../alerts/channel'
import { lookForConnection } from '../alerts/connect'
import { deliverAlert } from '../alerts/deliver'
import { paymentJobs } from '../payments'
import type { PaymentServices } from '../payments'
import type { JobHandler } from './worker'

/** Every job of the shop. */
export function jobHandler(payments: PaymentServices, alerts: AlertServices): JobHandler {
  const other = paymentJobs(payments)
  return async (job, now, stopping) => {
    switch (job.type) {
      case 'alert.deliver': return deliverAlert(alerts, job.payload, now, stopping)
      case 'alert.connect': return lookForConnection(alerts, job.payload, now, stopping)
      default: return other(job, now)
    }
  }
}
