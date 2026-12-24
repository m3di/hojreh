import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MAX_AMOUNT } from '../../../../shared/selling'
import { defineDriver } from '../../define'

/** The customer pays when the order arrives. Staff record it with the delivery. */
export const cashOnDelivery = defineDriver({
  kind: 'payment',
  id: 'cash-on-delivery',
  name: { fa: 'پرداخت هنگام تحویل', en: 'Pay on delivery' },
  capabilities: [],
  settings: z.strictObject({
    maximum: z.int().min(1).max(MAX_AMOUNT).meta({ money: true }).optional().describe('Not offered for orders above this many rials'),
  }),
  create({ maximum }) {
    return {
      flow: 'on-delivery',
      maxAmount: maximum,
      start: async () => ({ type: 'offline', reference: `delivery-${randomUUID()}` }),
      verify: async () => ({ status: 'pending' }),
    }
  },
})
