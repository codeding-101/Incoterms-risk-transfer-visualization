import {
  addDays,
  diffDays,
  enumerateDaysInclusive,
  getDayOfWeek,
  isWeekend,
  isWorkingDay,
  type IsoDate,
} from '@/domain/primitives/isoDate'
import { toMinor } from '@/domain/primitives/money'
import type { CurrencyCode, DDDayType, DDMode, DDSchedule, DDTier } from '@/rules/types'

export type DDPhase = 'combined' | 'demurrage' | 'detention'

export type DisputeReasonCode =
  | 'terminal_unavailable'
  | 'no_appointment_slot'
  | 'carrier_vessel_delay'
  | 'port_congestion_strike'
  | 'customs_hold_non_shipper'
  | 'public_holiday_closure'
  | 'other'

export interface DisputedDayEntry {
  date: IsoDate
  reason: DisputeReasonCode
  note?: string
}

export type DDDayStatus =
  | 'unavailable_pre_clock'
  | 'pre_clock'
  | 'free_time'
  | 'free_weekend_holiday'
  | 'disputed_excused'
  | 'non_billable_holiday'
  | 'billable'

export interface DDDayRecord {
  date: IsoDate
  phase: DDPhase
  dayOfWeek: number
  isWeekend: boolean
  isHoliday: boolean
  status: DDDayStatus
  freeDayNumber?: number
  chargeableDayNumber?: number
  tierIndex?: number
  /** Single-container daily rate in currency minor units. */
  dailyRatePerContainerMinor: number
  /** Total daily cost = dailyRatePerContainerMinor * containerCount. */
  dailyTotalMinor: number
  disputeReason?: DisputeReasonCode
  disputeNote?: string
}

export interface DDPhaseSummary {
  phase: DDPhase
  startDate: IsoDate
  endDate: IsoDate
  totalSpanDays: number
  unavailablePreClockDays: number
  freeDaysUsed: number
  freeDaysAllowance: number
  skippedWeekendHolidayDays: number
  disputedExcusedDays: number
  chargeableDays: number
  totalMinor: number
}

export interface DDCalculationInput {
  mode: DDMode
  currency: CurrencyCode
  containerCount: number
  freeTimeDayType: DDDayType
  chargeableDayType: DDDayType
  startDayInclusive: boolean
  holidays?: IsoDate[]
  disputedDays?: DisputedDayEntry[]
  dischargeDate: IsoDate
  availableDate?: IsoDate
  gateOutFullDate: IsoDate
  emptyReturnDate: IsoDate
  combinedSchedule?: DDSchedule
  demurrageSchedule?: DDSchedule
  detentionSchedule?: DDSchedule
  billedAmount?: number
}

export interface DDCalculationResult {
  mode: DDMode
  currency: CurrencyCode
  containerCount: number
  /** Full day-by-day breakdown with user's disputed days applied (primary interactive view). */
  days: DDDayRecord[]
  combinedSummary?: DDPhaseSummary
  demurrageSummary?: DDPhaseSummary
  detentionSummary?: DDPhaseSummary
  /** Total strictly per tariff rules (WITHOUT user disputed days excused, still honoring availableDate/holidays). */
  strictTotalMinor: number
  /** Total after excusing user-marked disputable days. */
  auditedTotalMinor: number
  /** Reduction attributable to excusable disputed days. */
  disputeSavingsMinor: number
  /** Carrier/forwarder invoiced amount in minor units (if provided). */
  billedTotalMinor?: number
  /** Positive means carrier overcharged relative to auditedTotalMinor. */
  overchargeVsBilledMinor?: number
}

function findTier(tiers: DDTier[], chargeableDayNumber: number): { tier: DDTier; tierIndex: number } {
  const sorted = [...tiers].sort((a, b) => a.fromDay - b.fromDay)
  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i]!
    const withinUpper = tier.toDay === null || chargeableDayNumber <= tier.toDay
    if (chargeableDayNumber >= tier.fromDay && withinUpper) {
      return { tier, tierIndex: i + 1 }
    }
  }
  const fallback = sorted[sorted.length - 1]
  if (!fallback) {
    throw new Error('D&D schedule must define at least one rate tier')
  }
  return { tier: fallback, tierIndex: sorted.length }
}

interface SpanEvalOptions {
  phase: DDPhase
  spanStart: IsoDate
  spanEnd: IsoDate
  availableDate?: IsoDate
  schedule: DDSchedule
  currency: CurrencyCode
  containerCount: number
  freeTimeDayType: DDDayType
  chargeableDayType: DDDayType
  startDayInclusive: boolean
  holidaySet: ReadonlySet<string>
  disputedMap: ReadonlyMap<string, DisputedDayEntry>
  applyDisputes: boolean
}

function evaluateSpan(opts: SpanEvalOptions): {
  days: DDDayRecord[]
  summary: DDPhaseSummary
} {
  const {
    phase,
    spanStart,
    spanEnd,
    availableDate,
    schedule,
    currency,
    containerCount,
    freeTimeDayType,
    chargeableDayType,
    startDayInclusive,
    holidaySet,
    disputedMap,
    applyDisputes,
  } = opts

  if (diffDays(spanStart, spanEnd) < 0) {
    throw new Error(`Invalid ${phase} date range: ${spanStart} > ${spanEnd}`)
  }

  const effectiveAnchor =
    availableDate && diffDays(spanStart, availableDate) > 0 ? availableDate : spanStart
  const clockStartDate = startDayInclusive ? effectiveAnchor : addDays(effectiveAnchor, 1)

  const dates = enumerateDaysInclusive(spanStart, spanEnd)
  const records: DDDayRecord[] = []

  let unavailablePreClockDays = 0
  let freeDaysUsed = 0
  let skippedWeekendHolidayDays = 0
  let disputedExcusedDays = 0
  let chargeableDays = 0
  let totalMinor = 0

  for (const date of dates) {
    const dow = getDayOfWeek(date)
    const weekend = isWeekend(date)
    const holiday = holidaySet.has(date)
    const working = isWorkingDay(date, holidaySet)
    const dispute = applyDisputes ? disputedMap.get(date) : undefined

    // 1. Pre-availability (FMC: container discharged but not available for pickup)
    if (availableDate && diffDays(date, availableDate) > 0) {
      unavailablePreClockDays++
      records.push({
        date,
        phase,
        dayOfWeek: dow,
        isWeekend: weekend,
        isHoliday: holiday,
        status: 'unavailable_pre_clock',
        dailyRatePerContainerMinor: 0,
        dailyTotalMinor: 0,
      })
      continue
    }

    // 2. Start-day excluded (clock begins next calendar day)
    if (diffDays(date, clockStartDate) > 0) {
      records.push({
        date,
        phase,
        dayOfWeek: dow,
        isWeekend: weekend,
        isHoliday: holiday,
        status: 'pre_clock',
        dailyRatePerContainerMinor: 0,
        dailyTotalMinor: 0,
      })
      continue
    }

    // 3. User-marked disputable excusable day (pauses both free-time consumption & billing)
    if (dispute) {
      disputedExcusedDays++
      records.push({
        date,
        phase,
        dayOfWeek: dow,
        isWeekend: weekend,
        isHoliday: holiday,
        status: 'disputed_excused',
        dailyRatePerContainerMinor: 0,
        dailyTotalMinor: 0,
        disputeReason: dispute.reason,
        disputeNote: dispute.note,
      })
      continue
    }

    // 4. Free time period
    if (freeDaysUsed < schedule.freeDays) {
      if (freeTimeDayType === 'working' && !working) {
        skippedWeekendHolidayDays++
        records.push({
          date,
          phase,
          dayOfWeek: dow,
          isWeekend: weekend,
          isHoliday: holiday,
          status: 'free_weekend_holiday',
          dailyRatePerContainerMinor: 0,
          dailyTotalMinor: 0,
        })
        continue
      }

      freeDaysUsed++
      records.push({
        date,
        phase,
        dayOfWeek: dow,
        isWeekend: weekend,
        isHoliday: holiday,
        status: 'free_time',
        freeDayNumber: freeDaysUsed,
        dailyRatePerContainerMinor: 0,
        dailyTotalMinor: 0,
      })
      continue
    }

    // 5. Chargeable period (after free time exhausted)
    if (chargeableDayType === 'working' && !working) {
      skippedWeekendHolidayDays++
      records.push({
        date,
        phase,
        dayOfWeek: dow,
        isWeekend: weekend,
        isHoliday: holiday,
        status: 'non_billable_holiday',
        dailyRatePerContainerMinor: 0,
        dailyTotalMinor: 0,
      })
      continue
    }

    chargeableDays++
    const { tier, tierIndex } = findTier(schedule.tiers, chargeableDays)
    const dailyRatePerContainerMinor = toMinor(tier.dailyRate, currency)
    const dailyTotalMinor = dailyRatePerContainerMinor * containerCount
    totalMinor += dailyTotalMinor

    records.push({
      date,
      phase,
      dayOfWeek: dow,
      isWeekend: weekend,
      isHoliday: holiday,
      status: 'billable',
      chargeableDayNumber: chargeableDays,
      tierIndex,
      dailyRatePerContainerMinor,
      dailyTotalMinor,
    })
  }

  return {
    days: records,
    summary: {
      phase,
      startDate: spanStart,
      endDate: spanEnd,
      totalSpanDays: dates.length,
      unavailablePreClockDays,
      freeDaysUsed,
      freeDaysAllowance: schedule.freeDays,
      skippedWeekendHolidayDays,
      disputedExcusedDays,
      chargeableDays,
      totalMinor,
    },
  }
}

export function calculateDD(input: DDCalculationInput): DDCalculationResult {
  const containerCount = Math.max(1, Math.trunc(input.containerCount))
  const holidaySet = new Set<string>(input.holidays ?? [])
  const disputedMap = new Map<string, DisputedDayEntry>(
    (input.disputedDays ?? []).map((entry) => [entry.date, entry]),
  )

  if (diffDays(input.dischargeDate, input.gateOutFullDate) < 0) {
    throw new Error('gateOutFullDate cannot precede dischargeDate')
  }
  if (diffDays(input.gateOutFullDate, input.emptyReturnDate) < 0) {
    throw new Error('emptyReturnDate cannot precede gateOutFullDate')
  }

  const billedTotalMinor =
    input.billedAmount !== undefined ? toMinor(input.billedAmount, input.currency) : undefined

  if (input.mode === 'combined') {
    if (!input.combinedSchedule) {
      throw new Error('combinedSchedule is required when mode is "combined"')
    }

    const baseOpts = {
      phase: 'combined' as const,
      spanStart: input.dischargeDate,
      spanEnd: input.emptyReturnDate,
      availableDate: input.availableDate,
      schedule: input.combinedSchedule,
      currency: input.currency,
      containerCount,
      freeTimeDayType: input.freeTimeDayType,
      chargeableDayType: input.chargeableDayType,
      startDayInclusive: input.startDayInclusive,
      holidaySet,
      disputedMap,
    }

    const strictEval = evaluateSpan({ ...baseOpts, applyDisputes: false })
    const auditedEval = evaluateSpan({ ...baseOpts, applyDisputes: true })

    return {
      mode: 'combined',
      currency: input.currency,
      containerCount,
      days: auditedEval.days,
      combinedSummary: auditedEval.summary,
      strictTotalMinor: strictEval.summary.totalMinor,
      auditedTotalMinor: auditedEval.summary.totalMinor,
      disputeSavingsMinor: strictEval.summary.totalMinor - auditedEval.summary.totalMinor,
      billedTotalMinor,
      overchargeVsBilledMinor:
        billedTotalMinor !== undefined ? billedTotalMinor - auditedEval.summary.totalMinor : undefined,
    }
  }

  // Separate mode: Demurrage (discharge -> gateOutFull) + Detention (gateOutFull -> emptyReturn)
  if (!input.demurrageSchedule || !input.detentionSchedule) {
    throw new Error('Both demurrageSchedule and detentionSchedule are required in "separate" mode')
  }

  const demBase = {
    phase: 'demurrage' as const,
    spanStart: input.dischargeDate,
    spanEnd: input.gateOutFullDate,
    availableDate: input.availableDate,
    schedule: input.demurrageSchedule,
    currency: input.currency,
    containerCount,
    freeTimeDayType: input.freeTimeDayType,
    chargeableDayType: input.chargeableDayType,
    startDayInclusive: input.startDayInclusive,
    holidaySet,
    disputedMap,
  }

  const detBase = {
    phase: 'detention' as const,
    spanStart: input.gateOutFullDate,
    spanEnd: input.emptyReturnDate,
    availableDate: undefined,
    schedule: input.detentionSchedule,
    currency: input.currency,
    containerCount,
    freeTimeDayType: input.freeTimeDayType,
    chargeableDayType: input.chargeableDayType,
    startDayInclusive: input.startDayInclusive,
    holidaySet,
    disputedMap,
  }

  const demStrict = evaluateSpan({ ...demBase, applyDisputes: false })
  const detStrict = evaluateSpan({ ...detBase, applyDisputes: false })
  const demAudited = evaluateSpan({ ...demBase, applyDisputes: true })
  const detAudited = evaluateSpan({ ...detBase, applyDisputes: true })

  const strictTotalMinor = demStrict.summary.totalMinor + detStrict.summary.totalMinor
  const auditedTotalMinor = demAudited.summary.totalMinor + detAudited.summary.totalMinor

  return {
    mode: 'separate',
    currency: input.currency,
    containerCount,
    days: [...demAudited.days, ...detAudited.days],
    demurrageSummary: demAudited.summary,
    detentionSummary: detAudited.summary,
    strictTotalMinor,
    auditedTotalMinor,
    disputeSavingsMinor: strictTotalMinor - auditedTotalMinor,
    billedTotalMinor,
    overchargeVsBilledMinor:
      billedTotalMinor !== undefined ? billedTotalMinor - auditedTotalMinor : undefined,
  }
}
