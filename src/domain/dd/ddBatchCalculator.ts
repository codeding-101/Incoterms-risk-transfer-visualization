import type { CurrencyCode } from '@/rules/types'
import { toMinor } from '@/domain/primitives/money'
import {
  calculateDD,
  type DDCalculationInput,
  type DDCalculationResult,
  type DisputedDayEntry,
} from './ddCalculator'
import {
  DEFAULT_FMC_ELEMENTS,
  deriveLastChargeDateFromDD,
  evaluateFmcCompliance,
} from './fmcCompliance'

export interface DDContainerRowInput {
  id: string
  containerNo: string
  blNo?: string
  containerSize?: '20GP' | '40GP' | '40HQ' | '40RF'
  dischargeDate: string
  availableDate?: string
  gateOutFullDate: string
  emptyReturnDate: string
  /** Optional carrier D&D invoice issue date (YYYY-MM-DD) for US FMC 46 CFR § 541.7 30-day statutory check. */
  invoiceIssueDate?: string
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
  /** Elapsed calendar days from last charge incurred to invoiceIssueDate (when provided). */
  fmcDaysToInvoice?: number
  /** Days past the 30-calendar-day statutory deadline under 46 CFR § 541.7(a). */
  fmcDaysOverdue?: number
  /** True when invoiceIssueDate exceeds 30 calendar days, eliminating payment obligation under 46 CFR § 541.5. */
  fmcObligationEliminated?: boolean
  /** Full invoiced amount subject to statutory waiver under 46 CFR § 541.5 when overdue. */
  fmcStatutoryWaiverMinor?: number
  status: 'overbilled' | 'clean' | 'underbilled' | 'invalid'
}

export interface DDBatchSummary {
  currency: CurrencyCode
  containerCount: number
  overbilledContainerCount: number
  invalidContainerCount: number
  /** Count of containers carrying an invoiceIssueDate scanned under 46 CFR § 541.7. */
  fmcScannedCount: number
  /** Count of containers exceeding the 30-calendar-day FMC statutory invoicing deadline (§ 541.5). */
  fmcLateContainerCount: number
  /** Total invoiced amount eligible for 100% statutory waiver under 46 CFR § 541.5 due to late invoicing. */
  totalFmcStatutoryWaiverMinor: number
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
  let fmcScannedCount = 0
  let fmcLateContainerCount = 0
  let totalFmcStatutoryWaiverMinor = 0
  let totalBillableDemurrageDays = 0
  let totalBillableDetentionDays = 0

  const containers: DDContainerBatchResult[] = rows.map((row) => {
    const billedMinor = Math.max(0, toMinor(row.billedAmount, currency))
    try {
      const rowInput: DDCalculationInput = {
        ...baseConfig,
        containerCount: 1,
        dischargeDate: row.dischargeDate,
        availableDate: row.availableDate || undefined,
        gateOutFullDate: row.gateOutFullDate,
        emptyReturnDate: row.emptyReturnDate,
        billedAmount: row.billedAmount,
        disputedDays: row.disputedDays ?? baseConfig.disputedDays ?? [],
      }
      const calc = calculateDD(rowInput)

      const strictMinor = calc.strictTotalMinor
      const auditedMinor = calc.auditedTotalMinor
      const diff = billedMinor - auditedMinor
      const recoverableMinor = Math.max(0, diff)

      // Optional per-container US FMC 46 CFR § 541.7(a) 30-calendar-day statutory invoicing check
      let fmcDaysToInvoice: number | undefined
      let fmcDaysOverdue: number | undefined
      let fmcObligationEliminated: boolean | undefined
      let fmcStatutoryWaiverMinor: number | undefined
      if (row.invoiceIssueDate && /^\d{4}-\d{2}-\d{2}$/.test(row.invoiceIssueDate)) {
        const lastChargeDate = deriveLastChargeDateFromDD(rowInput, calc)
        const fmc = evaluateFmcCompliance(
          {
            enabled: true,
            billingPartyType: 'vocc',
            billedPartyRole: 'consignee',
            lastChargeIncurredDate: lastChargeDate,
            invoiceIssueDate: row.invoiceIssueDate,
            disputeWindowDays: 30,
            elements: DEFAULT_FMC_ELEMENTS,
          },
          { ddResult: calc, billedTotalMinor: billedMinor, currency },
        )
        fmcScannedCount += 1
        fmcDaysToInvoice = fmc.daysToInvoice
        fmcDaysOverdue = fmc.daysOverdue
        fmcObligationEliminated = fmc.paymentObligationEliminated
        fmcStatutoryWaiverMinor = fmc.statutoryWaiverPotentialMinor
        if (fmc.paymentObligationEliminated) {
          fmcLateContainerCount += 1
          totalFmcStatutoryWaiverMinor += fmc.statutoryWaiverPotentialMinor
        }
      }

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
        fmcDaysToInvoice,
        fmcDaysOverdue,
        fmcObligationEliminated,
        fmcStatutoryWaiverMinor,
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
    fmcScannedCount,
    fmcLateContainerCount,
    totalFmcStatutoryWaiverMinor,
    totalBilledMinor,
    totalStrictMinor,
    totalAuditedMinor,
    totalRecoverableMinor,
    totalBillableDemurrageDays,
    totalBillableDetentionDays,
    containers,
  }
}
