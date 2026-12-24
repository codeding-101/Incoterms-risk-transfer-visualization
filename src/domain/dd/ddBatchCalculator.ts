import type { CurrencyCode } from '@/rules/types'
import { toMinor } from '@/domain/primitives/money'
import {
  calculateDD,
  type DDCalculationInput,
  type DDCalculationResult,
  type DisputedDayEntry,
} from './ddCalculator'

export interface DDContainerRowInput {
  id: string
  containerNo: string
  blNo?: string
  containerSize?: '20GP' | '40HQ' | '40GP'
  dischargeDate: string
  availableDate?: string
  gateOutFullDate: string
  emptyReturnDate: string
  /** Carrier billed D&D total for this container in baseConfig.currency */
  billedAmount: number
  /** Optional container-specific disputed days; falls back to baseConfig.disputedDays when omitted */
  disputedDays?: DisputedDayEntry[]
  note?: string
}

export interface DDContainerBatchResult {
  row: DDContainerRowInput
  calculation: DDCalculationResult | null
  error: string | null
  billedMinor: number
  strictMinor: number
  auditedMinor: number
  recoverableMinor: number
  status: 'overbilled' | 'clean' | 'underbilled' | 'invalid'
}

export interface DDBatchSummary {
  currency: CurrencyCode
  containerCount: number
  overbilledContainerCount: number
  invalidContainerCount: number
  totalBilledMinor: number
  totalStrictMinor: number
  totalAuditedMinor: number
  totalRecoverableMinor: number
  totalBillableDemurrageDays: number
  totalBillableDetentionDays: number
  containers: DDContainerBatchResult[]
}

export function getCalcDayTotals(calc: DDCalculationResult): {
  billableDemurrage: number
  billableDetention: number
  holidaySkips: number
  disputedDays: number
} {
  if (calc.mode === 'combined' && calc.combinedSummary) {
    return {
      billableDemurrage: calc.combinedSummary.chargeableDays,
      billableDetention: 0,
      holidaySkips: calc.combinedSummary.skippedWeekendHolidayDays,
      disputedDays: calc.combinedSummary.disputedExcusedDays,
    }
  }
  const dem = calc.demurrageSummary
  const det = calc.detentionSummary
  return {
    billableDemurrage: dem?.chargeableDays ?? 0,
    billableDetention: det?.chargeableDays ?? 0,
    holidaySkips: (dem?.skippedWeekendHolidayDays ?? 0) + (det?.skippedWeekendHolidayDays ?? 0),
    disputedDays: (dem?.disputedExcusedDays ?? 0) + (det?.disputedExcusedDays ?? 0),
  }
}

/**
 * Runs deterministic DST-immune D&D verification across an entire multi-container carrier invoice
 * using a shared tariff schedule (with optional per-container disputed day overrides).
 */
export function calculateDDBatch(
  baseConfig: DDCalculationInput,
  rows: DDContainerRowInput[],
): DDBatchSummary {
  const currency = baseConfig.currency
  let totalBilledMinor = 0
  let totalStrictMinor = 0
  let totalAuditedMinor = 0
  let totalRecoverableMinor = 0
  let overbilledContainerCount = 0
  let invalidContainerCount = 0
  let totalBillableDemurrageDays = 0
  let totalBillableDetentionDays = 0

  const containers: DDContainerBatchResult[] = rows.map((row) => {
    const billedMinor = Math.max(0, toMinor(row.billedAmount, currency))
    try {
      const calc = calculateDD({
        ...baseConfig,
        containerCount: 1,
        dischargeDate: row.dischargeDate,
        availableDate: row.availableDate || undefined,
        gateOutFullDate: row.gateOutFullDate,
        emptyReturnDate: row.emptyReturnDate,
        billedAmount: row.billedAmount,
        disputedDays: row.disputedDays ?? baseConfig.disputedDays ?? [],
      })

      const strictMinor = calc.strictTotalMinor
      const auditedMinor = calc.auditedTotalMinor
      const diff = billedMinor - auditedMinor
      const recoverableMinor = Math.max(0, diff)

      totalBilledMinor += billedMinor
      totalStrictMinor += strictMinor
      totalAuditedMinor += auditedMinor
      totalRecoverableMinor += recoverableMinor

      let status: DDContainerBatchResult['status'] = 'clean'
      if (diff > 0) {
        status = 'overbilled'
        overbilledContainerCount += 1
      } else if (diff < 0) {
        status = 'underbilled'
      }

      const dayTotals = getCalcDayTotals(calc)
      totalBillableDemurrageDays += dayTotals.billableDemurrage
      totalBillableDetentionDays += dayTotals.billableDetention

      return {
        row,
        calculation: calc,
        error: null,
        billedMinor,
        strictMinor,
        auditedMinor,
        recoverableMinor,
        status,
      }
    } catch (err) {
      invalidContainerCount += 1
      totalBilledMinor += billedMinor
      return {
        row,
        calculation: null,
        error: err instanceof Error ? err.message : 'Invalid D&D container dates',
        billedMinor,
        strictMinor: 0,
        auditedMinor: 0,
        recoverableMinor: 0,
        status: 'invalid',
      }
    }
  })

  return {
    currency,
    containerCount: rows.length,
    overbilledContainerCount,
    invalidContainerCount,
    totalBilledMinor,
    totalStrictMinor,
    totalAuditedMinor,
    totalRecoverableMinor,
    totalBillableDemurrageDays,
    totalBillableDetentionDays,
    containers,
  }
}
