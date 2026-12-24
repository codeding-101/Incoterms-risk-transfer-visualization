export type IsoDate = string

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86_400_000

export interface DateParts {
  year: number
  month: number
  day: number
}

/**
 * Parses and strictly validates an ISO calendar date string (YYYY-MM-DD).
 * Rejects invalid dates like 2025-02-29 or 2026-04-31.
 */
export function parseIsoDate(dateStr: string): DateParts {
  const match = ISO_DATE_RE.exec(dateStr.trim())
  if (!match) {
    throw new Error(`Invalid ISO date format (expected YYYY-MM-DD): "${dateStr}"`)
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Out-of-range ISO date: "${dateStr}"`)
  }

  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: "${dateStr}"`)
  }

  return { year, month, day }
}

/**
 * Converts YYYY-MM-DD to UTC integer day number since 1970-01-01.
 * Completely immune to local timezones and Daylight Saving Time (DST).
 */
export function toEpochDay(dateStr: IsoDate): number {
  const { year, month, day } = parseIsoDate(dateStr)
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY)
}

/**
 * Converts UTC epoch day integer back to YYYY-MM-DD.
 */
export function fromEpochDay(epochDay: number): IsoDate {
  const d = new Date(Math.trunc(epochDay) * MS_PER_DAY)
  const y = String(d.getUTCFullYear()).padStart(4, '0')
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function addDays(dateStr: IsoDate, days: number): IsoDate {
  return fromEpochDay(toEpochDay(dateStr) + Math.trunc(days))
}

/**
 * Returns end - start in exact calendar days (can be negative if end < start).
 */
export function diffDays(start: IsoDate, end: IsoDate): number {
  return toEpochDay(end) - toEpochDay(start)
}

/**
 * Returns UTC day of week: 0 = Sunday, 1 = Monday, ..., 6 = Saturday.
 */
export function getDayOfWeek(dateStr: IsoDate): number {
  const epochDay = toEpochDay(dateStr)
  return new Date(epochDay * MS_PER_DAY).getUTCDay()
}

export function isWeekend(dateStr: IsoDate): boolean {
  const dow = getDayOfWeek(dateStr)
  return dow === 0 || dow === 6
}

export function isWorkingDay(dateStr: IsoDate, holidays?: ReadonlySet<string>): boolean {
  if (isWeekend(dateStr)) return false
  if (holidays?.has(dateStr)) return false
  return true
}

/**
 * Enumerates every calendar date from start through end (inclusive).
 * Returns empty array if end < start.
 */
export function enumerateDaysInclusive(start: IsoDate, end: IsoDate): IsoDate[] {
  const startDay = toEpochDay(start)
  const endDay = toEpochDay(end)
  if (endDay < startDay) return []

  const result: IsoDate[] = []
  for (let d = startDay; d <= endDay; d++) {
    result.push(fromEpochDay(d))
  }
  return result
}
