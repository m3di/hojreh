import { PROVINCES } from '../../../shared/regions'
import { sellingDocument } from '../../../shared/selling'
import { selling } from '../../db/schema'
import type { ReviewContext } from '../define'
import { defineOperation } from '../define'
import { patchWith, readDocumentRow, writeDocumentRow } from '../document-row'
import { noInput, patchInput } from '../inputs'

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
    + '{"ordering": {"open": false, "message": {"en": "Back on Saturday"}}}. The list of delivery methods is replaced whole.',
  kind: 'write',
  input: patchInput,
  permission: 'settings.write',
  risk: 'direct',
  run: (ctx, { patch, expectedRevision }) => writeDocumentRow(ctx, selling, sellingDocument, {
    target: 'selling', expectedRevision, next: patchWith(patch),
  }),
})

export const sellingOperations = [getSelling, updateSelling] as const
