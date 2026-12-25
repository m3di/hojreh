import type { Calendar } from './dates'

/** A day as a person writes it, in the shop's calendar. */
export interface Day { year: number, month: number, day: number }

const DAY = 24 * 60 * 60 * 1000

function reader(calendar: Calendar, timeZone: string) {
  const format = new Intl.DateTimeFormat(`en-US-u-ca-${calendar === 'jalali' ? 'persian' : 'gregory'}-nu-latn`, { year: 'numeric', month: 'numeric', day: 'numeric', timeZone })
  return (at: number): Day => {
    const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
    return { year: parts.year!, month: parts.month!, day: parts.day! }
  }
}

/** The day of a moment, as clocks in this time zone show it. */
export const dayOf = (at: Date | string, calendar: Calendar, timeZone: string): Day => reader(calendar, timeZone)(new Date(at).getTime())

const order = ({ year, month, day }: Day) => (year * 100 + month) * 100 + day

/** The first moment of a day in this time zone. Null when the calendar has no such day, such as 30 Esfand of most years. */
export function startOfDay(wanted: Day, calendar: Calendar, timeZone: string): Date | null {
  const read = reader(calendar, timeZone)
  const target = order(wanted)
  const { year, month, day } = wanted
  // A little before it for certain, in either calendar, and then hour by hour: a day need not start at a whole number of days from here.
  const [first, firstMonth] = calendar === 'jalali' ? [Date.UTC(year + 621, 2, 19), month - 1] : [Date.UTC(year, 0, 1), month - 1]
  let at = first + (firstMonth * 30 + day - 4) * DAY
  while (order(read(at)) >= target) at -= DAY
  while (order(read(at + DAY)) < target) at += DAY
  // The day starts within the next 24 hours. Time zones are off by quarters of an hour at the least.
  for (const step of [60 * 60 * 1000, 15 * 60 * 1000]) while (order(read(at + step)) < target) at += step
  at += 15 * 60 * 1000
  return order(read(at)) === target ? new Date(at) : null
}

/** How many days a month has. */
export function daysIn(year: number, month: number, calendar: Calendar): number {
  for (const day of [31, 30, 29]) if (startOfDay({ year, month, day }, calendar, 'UTC')) return day
  return 28
}

/** The names of the twelve months, in the language of the reader. */
export function monthNames(calendar: Calendar, locale: string): string[] {
  const format = new Intl.DateTimeFormat(`${locale}-u-ca-${calendar === 'jalali' ? 'persian' : 'gregory'}`, { month: 'long', timeZone: 'UTC' })
  const year = calendar === 'jalali' ? 1400 : 2020
  return Array.from({ length: 12 }, (_, index) => format.format(startOfDay({ year, month: index + 1, day: 1 }, calendar, 'UTC')!))
}
