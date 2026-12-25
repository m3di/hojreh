import { LANGUAGES } from './languages'
import type { Language } from './languages'

export type Calendar = 'jalali' | 'gregorian'

export interface DateFormat {
  language: Language
  calendar: Calendar
  timeZone: string
  /** Adds hours and minutes. */
  time?: boolean
}

/** Shows a stored UTC time in the shop's calendar and time zone. */
export function formatDate(value: Date | string | number, format: DateFormat): string {
  const calendar = format.calendar === 'jalali' ? 'persian' : 'gregory'
  return new Intl.DateTimeFormat(`${LANGUAGES[format.language].locale}-u-ca-${calendar}`, {
    dateStyle: 'long',
    timeStyle: format.time ? 'short' : undefined,
    timeZone: format.timeZone,
  }).format(new Date(value))
}
