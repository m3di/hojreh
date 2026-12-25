import { closeUnknownPayment, listUnknownPayments } from './unknown'

/** The steps of a payment are in `settle.ts` and cannot be called by name. Payment drivers are set up with `drivers.configure`. */
export const paymentsOperations = [listUnknownPayments, closeUnknownPayment] as const
