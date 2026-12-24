import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizeDigits } from '../../../../shared/digits'
import { translatedText } from '../../../../shared/translated'
import { defineDriver } from '../../define'

const same = (text: string) => ({ fa: text, en: text })

/** The customer sends money to the shop's card or account and enters the reference. Staff look for it and confirm. */
export const manualTransfer = defineDriver({
  kind: 'payment',
  id: 'manual-transfer',
  name: { fa: 'کارت به کارت یا واریز', en: 'Bank transfer' },
  capabilities: [],
  settings: z.strictObject({
    holder: z.string().trim().min(2).max(100).describe('Name of the account holder'),
    card: z.string().transform(text => normalizeDigits(text).replace(/[\s-]/g, '')).pipe(z.string().regex(/^\d{16}$/, 'A card number has 16 digits')).optional()
      .describe('Card number that customers send money to'),
    iban: z.string().transform(text => normalizeDigits(text).toUpperCase().replace(/[\s-]/g, '')).pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, 'Use an IBAN such as IR…')).optional()
      .describe('IBAN (شبا) that customers send money to'),
    instructions: translatedText(500).default({}).describe('Anything else the customer should know, per language'),
  }).refine(value => value.card || value.iban, { path: ['card'], message: 'Give a card number or an IBAN', params: { reason: 'card_or_iban' } }),
  create({ holder, card, iban, instructions }) {
    return {
      flow: 'transfer',
      instructions: [
        ...card ? [{ label: { fa: 'شماره کارت', en: 'Card number' }, value: same(card.replace(/(\d{4})(?=\d)/g, '$1 ')) }] : [],
        ...iban ? [{ label: { fa: 'شماره شبا', en: 'IBAN' }, value: same(iban) }] : [],
        { label: { fa: 'به نام', en: 'Account holder' }, value: same(holder) },
        ...Object.keys(instructions).length ? [{ label: { fa: 'توضیح', en: 'Please note' }, value: instructions }] : [],
      ],
      start: async () => ({ type: 'offline', reference: `transfer-${randomUUID()}` }),
      // Only a person can see whether the money arrived.
      verify: async () => ({ status: 'pending' }),
    }
  },
})
