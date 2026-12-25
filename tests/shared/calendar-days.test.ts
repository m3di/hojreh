import { describe, expect, it } from 'vitest'
import { dayOf, daysIn, monthNames, startOfDay } from '../../shared/calendar-days'

describe('days in the shop\'s calendar', () => {
  it('start at midnight where the shop is', () => {
    expect(startOfDay({ year: 1406, month: 1, day: 1 }, 'jalali', 'Asia/Tehran')?.toISOString()).toBe('2027-03-20T20:30:00.000Z')
    expect(startOfDay({ year: 2027, month: 1, day: 1 }, 'gregorian', 'Asia/Tehran')?.toISOString()).toBe('2026-12-31T20:30:00.000Z')
    // The day the clocks go forward starts an hour nearer to noon.
    expect(startOfDay({ year: 2027, month: 3, day: 29 }, 'gregorian', 'Europe/Berlin')?.toISOString()).toBe('2027-03-28T22:00:00.000Z')
    expect(startOfDay({ year: 2027, month: 7, day: 1 }, 'gregorian', 'America/Los_Angeles')?.toISOString()).toBe('2027-07-01T07:00:00.000Z')
  })

  it('go there and back for every day of some years', () => {
    for (const calendar of ['jalali', 'gregorian'] as const) {
      for (const year of calendar === 'jalali' ? [1403, 1405] : [2024, 2027]) {
        for (let month = 1; month <= 12; month++) {
          for (let day = 1; day <= daysIn(year, month, calendar); day++) {
            expect(dayOf(startOfDay({ year, month, day }, calendar, 'Asia/Tehran')!, calendar, 'Asia/Tehran')).toEqual({ year, month, day })
          }
        }
      }
    }
  }, 30_000)

  it('know the length of a month, with leap years', () => {
    expect([1403, 1404, 1405].map(year => daysIn(year, 12, 'jalali'))).toEqual([30, 29, 29])
    expect([2024, 2027].map(year => daysIn(year, 2, 'gregorian'))).toEqual([29, 28])
    expect(startOfDay({ year: 1404, month: 12, day: 30 }, 'jalali', 'UTC')).toBeNull()
  })

  it('names the months', () => {
    expect(monthNames('jalali', 'fa')).toMatchObject({ 0: 'فروردین', 9: 'دی', 11: 'اسفند' })
    expect(monthNames('gregorian', 'en')).toMatchObject({ 0: 'January', 11: 'December' })
  })
})
