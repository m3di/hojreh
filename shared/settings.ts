import { z } from 'zod'
import { normalizeDigits } from './digits'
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

/** `reason` is how the panel finds its text for a refusal: `errors.reason.<reason>`. */
const because = (reason: string, message: string) => ({ message, params: { reason } })

const isEmail = (value: string) => z.email().safeParse(value).success

/** Shop settings. Everything here is public: secrets belong in driver settings. */
export const settingsSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  name: translatedText(80)
    .refine(name => Object.values(name).some(Boolean), because('name_needed', 'The shop needs a name in at least one language'))
    .default({ fa: 'حجره', en: 'Hojreh' })
    .describe('Shop name per language'),
  description: translatedText(200).default({}).describe('One sentence about the shop, for its footer and for search engines'),
  contact: z.strictObject({
    phone: z.string().trim().max(30).transform(normalizeDigits).default('').describe('As customers should see it. Empty for none'),
    email: z.string().trim().max(200).refine(value => !value || isEmail(value), because('bad_email', 'This is not an email address')).default(''),
    address: translatedText(300).default({}),
  }).prefault({}).describe('How customers can reach the shop. Public'),
  languages: z.strictObject({
    default: z.enum(LANGUAGE_CODES).default('fa'),
    enabled: z.array(z.enum(LANGUAGE_CODES)).min(1).default(['fa', 'en']),
  })
    .refine(value => value.enabled.includes(value.default), because('default_language_off', 'The default language must be enabled'))
    .refine(value => new Set(value.enabled).size === value.enabled.length, because('listed_twice', 'A language is listed twice'))
    .prefault({}),
  currency: z.strictObject({
    code: z.literal('IRR').default('IRR'),
    display: z.enum(['toman', 'rial']).default('toman').describe('Unit shown to customers; storage is always rial'),
  }).prefault({}),
  calendar: z.enum(['jalali', 'gregorian']).default('jalali'),
  timeZone: z.string().refine(isTimeZone, because('unknown_time_zone', 'Unknown time zone')).default('Asia/Tehran'),
})

export type Settings = z.output<typeof settingsSchema>

export const settingsDocument: DocumentDefinition<typeof settingsSchema> = {
  name: 'settings',
  version: 1,
  schema: settingsSchema,
  migrations: {},
}
