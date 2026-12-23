import { z } from 'zod'
import { LANGUAGE_CODES } from './languages'
import { translatedText } from './translated'
import type { DocumentDefinition } from './documents'

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  }
  catch {
    return false
  }
}

/** Shop settings. Everything here is public: secrets belong in driver settings. */
export const settingsSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  name: translatedText(80)
    .refine(name => Object.values(name).some(Boolean), 'The shop needs a name in at least one language')
    .default({ fa: 'حجره', en: 'Hojreh' })
    .describe('Shop name per language'),
  languages: z.strictObject({
    default: z.enum(LANGUAGE_CODES).default('fa'),
    enabled: z.array(z.enum(LANGUAGE_CODES)).min(1).default(['fa', 'en']),
  })
    .refine(value => value.enabled.includes(value.default), 'The default language must be enabled')
    .refine(value => new Set(value.enabled).size === value.enabled.length, 'A language is listed twice')
    .prefault({}),
  currency: z.strictObject({
    code: z.literal('IRR').default('IRR'),
    display: z.enum(['toman', 'rial']).default('toman').describe('Unit shown to customers; storage is always rial'),
  }).prefault({}),
  calendar: z.enum(['jalali', 'gregorian']).default('jalali'),
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone').default('Asia/Tehran'),
})

export type Settings = z.output<typeof settingsSchema>

export const settingsDocument: DocumentDefinition<typeof settingsSchema> = {
  name: 'settings',
  version: 1,
  schema: settingsSchema,
  migrations: {},
}
