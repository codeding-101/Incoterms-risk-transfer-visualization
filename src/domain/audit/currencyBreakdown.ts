import type { CurrencyCode } from '@/rules/types'
import {
  convertMinorCurrency,
  fromMinor,
  toMinor,
} from '@/domain/primitives/money'
import type { AuditReport, BillLineItem, ShipmentContext } from './types'

export interface CurrencyBreakdownRow {
  currency: CurrencyCode
  lineCount: number
  /** Sum of billed original-currency amounts across lines in this currency (in currency's minor units). */
  originalBilledMinor: number
  /** Sum of billed settlement amounts in shipment.settlementCurrency minor units. */
  settlementBilledMinor: number
  /** Sum of per-line deduplicated hard disputable savings in settlementCurrency minor units. */
  settlementHardDisputedMinor: number
  /** Audited payable in settlementCurrency minor units. */
  settlementPayableMinor: number
  /** Sum of R5 FX markup losses in settlementCurrency minor units for this currency. */
  fxMarkupLossMinor: number
  /** Weighted average billed FX rate applied on this currency (1 if same as settlementCurrency). */
  weightedBilledFxRate: number
  /** Benchmark FX rate for this currency (1 if same as settlementCurrency). */
  benchmarkFxRate: number
  /**
   * Suggested direct original-currency wire payable (e.g. paying USD directly to avoid forwarder FX markup),
   * computed by converting settlementPayableMinor back to `currency` at benchmarkFxRate (or exact original billed minus original-equivalent dispute).
   */
  suggestedOriginalPayableMinor: number
}

export interface MultiCurrencySettlementSummary {
  settlementCurrency: CurrencyCode
  isMultiCurrency: boolean
  totalFxMarkupLossMinor: number
  rows: CurrencyBreakdownRow[]
}

/**
 * Aggregates an audited freight invoice by original billing currency using exact BigInt fixed-point math,
 * quantifying per-currency wire payables and hidden FX markup leakage for Finance settlement.
 */
export function computeCurrencyBreakdown(
  shipment: ShipmentContext,
  billItems: BillLineItem[],
  report: AuditReport,
): MultiCurrencySettlementSummary {
  const settlementCcy = shipment.settlementCurrency
  const summaryById = new Map(report.lineSummaries.map((s) => [s.lineItemId, s]))

  const groups = new Map<
    CurrencyCode,
    {
      lineCount: number
      originalBilledMinor: number
      settlementBilledMinor: number
      settlementHardDisputedMinor: number
      settlementPayableMinor: number
      fxMarkupLossMinor: number
      weightedFxNumerator: number
      weightedFxDenominator: number
    }
  >()

  for (const item of billItems) {
    const lineSummary = summaryById.get(item.id)
    const origMinor = Math.max(0, toMinor(item.billedAmount, item.currency))
    const settleBilled = lineSummary?.billedSettlementMinor ?? 0
    const settleDisputed = lineSummary?.hardDisputedMinor ?? 0
    const settlePayable = lineSummary?.auditedPayableMinor ?? settleBilled

    const fxLoss = (lineSummary?.findings ?? [])
      .filter((f) => f.category === 'fx' && !f.isAdvisory)
      .reduce((sum, f) => sum + Math.max(0, f.disputedAmountMinor), 0)

    const effectiveFx =
      item.currency === settlementCcy
        ? 1
        : item.billedFxRate && item.billedFxRate > 0
          ? item.billedFxRate
          : shipment.benchmarkFxRates[item.currency] ?? 1

    const acc = groups.get(item.currency) ?? {
      lineCount: 0,
      originalBilledMinor: 0,
      settlementBilledMinor: 0,
      settlementHardDisputedMinor: 0,
      settlementPayableMinor: 0,
      fxMarkupLossMinor: 0,
      weightedFxNumerator: 0,
      weightedFxDenominator: 0,
    }

    acc.lineCount += 1
    acc.originalBilledMinor += origMinor
    acc.settlementBilledMinor += settleBilled
    acc.settlementHardDisputedMinor += settleDisputed
    acc.settlementPayableMinor += settlePayable
    acc.fxMarkupLossMinor += fxLoss
    const origMajorAbs = Math.abs(fromMinor(origMinor, item.currency))
    acc.weightedFxNumerator += origMajorAbs * effectiveFx
    acc.weightedFxDenominator += origMajorAbs

    groups.set(item.currency, acc)
  }

  const rows: CurrencyBreakdownRow[] = []
  let totalFxMarkupLossMinor = 0

  for (const [currency, acc] of groups.entries()) {
    totalFxMarkupLossMinor += acc.fxMarkupLossMinor
    const benchmarkFx =
      currency === settlementCcy
        ? 1
        : shipment.benchmarkFxRates[currency] && shipment.benchmarkFxRates[currency]! > 0
          ? shipment.benchmarkFxRates[currency]!
          : 1
    const weightedFx =
      currency === settlementCcy
        ? 1
        : acc.weightedFxDenominator > 0
          ? Number((acc.weightedFxNumerator / acc.weightedFxDenominator).toFixed(4))
          : benchmarkFx

    const suggestedOriginalPayableMinor =
      currency === settlementCcy
        ? acc.settlementPayableMinor
        : convertMinorCurrency(
            acc.settlementPayableMinor,
            settlementCcy,
            currency,
            1 / benchmarkFx,
          )

    rows.push({
      currency,
      lineCount: acc.lineCount,
      originalBilledMinor: acc.originalBilledMinor,
      settlementBilledMinor: acc.settlementBilledMinor,
      settlementHardDisputedMinor: acc.settlementHardDisputedMinor,
      settlementPayableMinor: acc.settlementPayableMinor,
      fxMarkupLossMinor: acc.fxMarkupLossMinor,
      weightedBilledFxRate: weightedFx,
      benchmarkFxRate: benchmarkFx,
      suggestedOriginalPayableMinor,
    })
  }

  // Sort by highest settlement billed descending so primary billing currencies lead
  rows.sort((a, b) => b.settlementBilledMinor - a.settlementBilledMinor)

  return {
    settlementCurrency: settlementCcy,
    isMultiCurrency: rows.length > 1,
    totalFxMarkupLossMinor,
    rows,
  }
}
