import { settingsDocument, settingsSchema } from '../../../shared/settings'
import { settings } from '../../db/schema'
import { defineOperation } from '../define'
import { patchWith, readDocumentRow, writeDocumentRow } from '../document-row'
import { noInput, patchInput } from '../inputs'

export const getSettings = defineOperation({
  name: 'settings.get',
  description: 'Shop name, description, contact details with opening hours and social links, languages, currency display, calendar and time zone.',
  kind: 'read',
  input: noInput,
  permission: 'settings.read',
  risk: 'direct',
  async run(ctx) {
    const { doc, revision } = await readDocumentRow(ctx, settings, settingsDocument)
    return { doc, revision }
  },
})

export const updateSettings = defineOperation({
  name: 'settings.update',
  description: 'Changes the shop\'s name, description, contact details, opening hours, social links, languages, currency display, calendar or time zone. Applies at once.',
  kind: 'write',
  input: patchInput(settingsSchema),
  permission: 'settings.write',
  risk: 'direct',
  run: (ctx, { patch, expectedRevision }) => writeDocumentRow(ctx, settings, settingsDocument, {
    target: 'settings', expectedRevision, next: patchWith(patch),
  }),
})

export const settingsOperations = [getSettings, updateSettings] as const
