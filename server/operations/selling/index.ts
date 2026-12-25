import { eq } from 'drizzle-orm'
import { PROVINCES } from '../../../shared/regions'
import { sellingDocument, sellingSchema } from '../../../shared/selling'
import { products, selling } from '../../db/schema'
import type { ReviewContext } from '../define'
import { defineOperation } from '../define'
import { patchWith, readDocumentRow, writeDocumentRow } from '../document-row'
import { noInput, patchInput } from '../inputs'
import { paymentMethods, unreadableMethods } from '../payments/methods'

export const readSelling = async (ctx: ReviewContext) => (await readDocumentRow(ctx, selling, sellingDocument)).doc

export const getSelling = defineOperation({
  name: 'selling.get',
  description: 'Whether the shop takes orders, order limits, how long goods are held for unpaid orders, and delivery methods with '
    + 'prices and regions. Amounts are in rials. Also lists the ids of provinces.',
  kind: 'read',
  input: noInput,
  permission: 'settings.read',
  risk: 'direct',
  async run(ctx) {
    const { doc, revision } = await readDocumentRow(ctx, selling, sellingDocument)
    return { doc, revision, provinces: PROVINCES }
  },
})

export const updateSelling = defineOperation({
  name: 'selling.update',
  description: 'Changes how the shop sells. Applies at once. To pause ordering for the whole shop send '
    + '{"ordering": {"open": false, "message": {"en": "Back on Saturday"}}}. The list of delivery methods is replaced whole. '
    + 'When the carrier collects its price at the door, use priceType "collect", never price 0.',
  kind: 'write',
  input: patchInput(sellingSchema),
  permission: 'settings.write',
  risk: 'direct',
  run: (ctx, { patch, expectedRevision }) => writeDocumentRow(ctx, selling, sellingDocument, {
    target: 'selling', expectedRevision, next: patchWith(patch),
  }),
})

/** Why nobody can order, or nobody with real money. In the order in which a shop is set up. */
export const SELLING_BLOCKERS = ['nothing-to-sell', 'no-delivery', 'no-payment', 'only-test-payment', 'paused'] as const

export const checkSelling = defineOperation({
  name: 'selling.check',
  description: 'Whether customers can order now, and if not, everything that is in the way: nothing-to-sell (no product on the shop), no-delivery (no active '
    + 'delivery method), no-payment (no way to pay is set up), only-test-payment (no order brings real money), paused (ordering is closed). '
    + 'Ways to pay are set up by the owner at /panel/payment-methods, and by no tool: a person decides where the money goes. '
    + 'unreadable: payment methods whose secrets were stored with another HOJREH_SECRET_KEY. Only the owner can enter them again.',
  kind: 'read',
  input: noInput,
  permission: 'settings.read',
  risk: 'direct',
  async run(ctx) {
    const { ordering, delivery } = await readSelling(ctx)
    const methods = await paymentMethods(ctx, 0)
    const onShop = await ctx.db.$count(products, eq(products.status, 'active'))
    const inTheWay: Record<typeof SELLING_BLOCKERS[number], boolean> = {
      'nothing-to-sell': onShop === 0,
      'no-delivery': !delivery.some(method => method.active),
      'no-payment': methods.length === 0,
      'only-test-payment': methods.length > 0 && methods.every(method => method.test),
      'paused': !ordering.open,
    }
    const blockers = SELLING_BLOCKERS.filter(name => inTheWay[name])
    return { ready: blockers.length === 0, blockers, payments: methods.map(({ id, name, test }) => ({ id, name, test })), unreadable: await unreadableMethods(ctx) }
  },
})

export const sellingOperations = [getSelling, checkSelling, updateSelling] as const
