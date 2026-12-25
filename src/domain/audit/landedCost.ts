import type { CurrencyCode } from '@/rules/types'
import { divRoundHalfUp, toMinor } from '@/domain/primitives/money'
import type { AuditFinding, AuditReport, LineAuditSummary } from './types'

/**
 * Produces a recalculated AuditReport containing ONLY the user-selected finding IDs,
 * preserving exact per-line deduplication caps so selective dispute exports never double-count.
 */
export function filterAuditReportByFindingIds(
  report: AuditReport,
  selectedFindingIds: ReadonlySet<string>,
): AuditReport {
  const findings = report.findings.filter((f) => selectedFindingIds.has(f.id))
  const byLine = new Map<string, AuditFinding[]>()
  for (const f of findings) {
    const arr = byLine.get(f.lineItemId) ?? []
    arr.push(f)
    byLine.set(f.lineItemId, arr)
  }

  let totalBilledMinor = 0
  let totalHardDisputedMinor = 0
  let totalAdvisoryDisputedMinor = 0

  const lineSummaries: LineAuditSummary[] = report.lineSummaries.map((orig) => {
    const lineFindings = byLine.get(orig.lineItemId) ?? []
    const lineBilled = Math.max(0, orig.billedSettlementMinor)

    let maxHard = 0
    let maxAdvisory = 0
    for (const f of lineFindings) {
      if (f.isAdvisory) {
        if (f.disputedAmountMinor > maxAdvisory) maxAdvisory = f.disputedAmountMinor
      } else {
        if (f.disputedAmountMinor > maxHard) maxHard = f.disputedAmountMinor
      }
    }

    const hardDisputedMinor = Math.min(lineBilled, maxHard)
    const remainingCap = Math.max(0, lineBilled - hardDisputedMinor)
    const advisoryDisputedMinor = Math.min(remainingCap, maxAdvisory)

    totalBilledMinor += lineBilled
    totalHardDisputedMinor += hardDisputedMinor
    totalAdvisoryDisputedMinor += advisoryDisputedMinor

    return {
      ...orig,
      hardDisputedMinor,
      advisoryDisputedMinor,
      auditedPayableMinor: lineBilled - hardDisputedMinor,
      findings: lineFindings,
    }
  })

  return {
    ...report,
    totalBilledMinor,
    totalHardDisputedMinor,
    totalAdvisoryDisputedMinor,
    auditedPayableMinor: totalBilledMinor - totalHardDisputedMinor,
    counts: {
      error: findings.filter((f) => f.severity === 'error').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      advisory: findings.filter((f) => f.severity === 'advisory').length,
    },
    findings,
    lineSummaries,
  }
}

export interface LandedCostAllocationInput {
  currency: CurrencyCode
  totalBilledMinor: number
  auditedPayableMinor: number
  cargoValueMajor?: number
  unitCount?: number
  volumeCbm?: number
  grossWeightKg?: number
}

export interface LandedCostAllocationResult {
  currency: CurrencyCode
  savedMinor: number
  freightToValueBeforePct: number | null
  freightToValueAfterPct: number | null
  /** Percentage points of gross product margin protected by the freight audit. */
  grossMarginProtectedPct: number | null
  costPerUnitBeforeMinor: number | null
  costPerUnitAfterMinor: number | null
  savingPerUnitMinor: number | null
  costPerCbmAfterMinor: number | null
  costPerKgAfterMinor: number | null
}

function divideMinorByDecimal(minor: number, divisor: number): number {
  const SCALE = 1000n
  const scaledDivisor = BigInt(Math.max(1, Math.round(divisor * 1000)))
  return Number(divRoundHalfUp(BigInt(Math.trunc(minor)) * SCALE, scaledDivisor))
}

/**
 * Computes exact per-unit / per-CBM / per-KG landed freight cost allocation and
 * gross-margin protection percentage points using fixed-point BigInt math.
 */
export function computeLandedCostAllocation(
  input: LandedCostAllocationInput,
): LandedCostAllocationResult {
  const {
    currency,
    totalBilledMinor,
    auditedPayableMinor,
    cargoValueMajor,
    unitCount,
    volumeCbm,
    grossWeightKg,
  } = input

  const savedMinor = Math.max(0, totalBilledMinor - auditedPayableMinor)

  let freightToValueBeforePct: number | null = null
  let freightToValueAfterPct: number | null = null
  let grossMarginProtectedPct: number | null = null

  if (cargoValueMajor && Number.isFinite(cargoValueMajor) && cargoValueMajor > 0) {
    const cargoMinor = toMinor(cargoValueMajor, currency)
    if (cargoMinor > 0) {
      freightToValueBeforePct = Number(((totalBilledMinor / cargoMinor) * 100).toFixed(2))
      freightToValueAfterPct = Number(((auditedPayableMinor / cargoMinor) * 100).toFixed(2))
      grossMarginProtectedPct = Number(((savedMinor / cargoMinor) * 100).toFixed(2))
    }
  }

  let costPerUnitBeforeMinor: number | null = null
  let costPerUnitAfterMinor: number | null = null
  let savingPerUnitMinor: number | null = null

  if (unitCount && Number.isFinite(unitCount) && unitCount > 0) {
    costPerUnitBeforeMinor = divideMinorByDecimal(totalBilledMinor, unitCount)
    costPerUnitAfterMinor = divideMinorByDecimal(auditedPayableMinor, unitCount)
    savingPerUnitMinor = Math.max(0, costPerUnitBeforeMinor - costPerUnitAfterMinor)
  }

  const costPerCbmAfterMinor =
    volumeCbm && Number.isFinite(volumeCbm) && volumeCbm > 0
      ? divideMinorByDecimal(auditedPayableMinor, volumeCbm)
      : null

  const costPerKgAfterMinor =
    grossWeightKg && Number.isFinite(grossWeightKg) && grossWeightKg > 0
      ? divideMinorByDecimal(auditedPayableMinor, grossWeightKg)
      : null

  return {
    currency,
    savedMinor,
    freightToValueBeforePct,
    freightToValueAfterPct,
    grossMarginProtectedPct,
    costPerUnitBeforeMinor,
    costPerUnitAfterMinor,
    savingPerUnitMinor,
    costPerCbmAfterMinor,
    costPerKgAfterMinor,
  }
}
