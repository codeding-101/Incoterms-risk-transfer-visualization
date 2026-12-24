import { describe, expect, it } from 'vitest'
import {
  addDays,
  diffDays,
  enumerateDaysInclusive,
  getDayOfWeek,
  isWeekend,
  isWorkingDay,
  parseIsoDate,
  toEpochDay,
  fromEpochDay,
} from '@/domain/primitives/isoDate'

describe('isoDate UTC calendar primitives', () => {
  it('parses valid ISO dates and round-trips through epoch days', () => {
    expect(parseIsoDate('2026-05-18')).toEqual({ year: 2026, month: 5, day: 18 })
    const epoch = toEpochDay('2026-05-18')
    expect(fromEpochDay(epoch)).toBe('2026-05-18')
  })

  it('strictly rejects non-existent calendar dates and bad formats', () => {
    expect(() => parseIsoDate('2025-02-29')).toThrow()
    expect(() => parseIsoDate('2026-04-31')).toThrow()
    expect(() => parseIsoDate('2026-13-01')).toThrow()
    expect(() => parseIsoDate('2026/05/01')).toThrow()
    expect(() => parseIsoDate('not-a-date')).toThrow()
  })

  it('handles leap years cleanly', () => {
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01')
    expect(diffDays('2024-02-28', '2024-03-01')).toBe(2)
    expect(diffDays('2025-02-28', '2025-03-01')).toBe(1)
  })

  it('remains immune to US Daylight Saving Time spring-forward and fall-back transitions', () => {
    // 2026 US DST starts 2026-03-08, ends 2026-11-01
    expect(diffDays('2026-03-07', '2026-03-09')).toBe(2)
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09')
    expect(diffDays('2026-10-31', '2026-11-02')).toBe(2)
    expect(addDays('2026-10-31', 2)).toBe('2026-11-02')
  })

  it('crosses year boundaries accurately', () => {
    expect(addDays('2025-12-30', 4)).toBe('2026-01-03')
    expect(diffDays('2025-12-30', '2026-01-03')).toBe(4)
  })

  it('identifies day of week, weekends, and working days with holidays', () => {
    // 2026-05-18 is Monday, 2026-05-23 is Saturday, 2026-05-24 is Sunday, 2026-05-25 is Memorial Day (Mon)
    expect(getDayOfWeek('2026-05-18')).toBe(1)
    expect(isWeekend('2026-05-18')).toBe(false)
    expect(isWeekend('2026-05-23')).toBe(true)
    expect(isWeekend('2026-05-24')).toBe(true)

    const holidays = new Set(['2026-05-25'])
    expect(isWorkingDay('2026-05-22', holidays)).toBe(true)
    expect(isWorkingDay('2026-05-23', holidays)).toBe(false)
    expect(isWorkingDay('2026-05-25', holidays)).toBe(false)
  })

  it('enumerates inclusive date spans and returns empty for inverted spans', () => {
    expect(enumerateDaysInclusive('2026-06-01', '2026-06-03')).toEqual([
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
    ])
    expect(enumerateDaysInclusive('2026-06-01', '2026-06-01')).toEqual(['2026-06-01'])
    expect(enumerateDaysInclusive('2026-06-05', '2026-06-01')).toEqual([])
  })
})
