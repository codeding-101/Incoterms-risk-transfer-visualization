import type { CurrencyCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { toMinor } from '@/domain/primitives/money'
import type { MonthlySpendPoint } from './ledgerTrends'

export type BudgetStatus =
  | 'no_budget'
  | 'within_budget'
  | 'saved_by_audit'
  | 'near_limit'
  | 'over_budget'

export interface MonthlyBudgetEvaluation {
  month: string
  currency: CurrencyCode
  shipmentCount: number
  budgetMinor: number
  invoicedMinor: number
  disputedMinor: number
  auditedPayableMinor: number
  invoicedUtilizationPct: number
  auditedUtilizationPct: number
  /** Positive = under budget; negative = over budget (before audit deductions). */
  varianceBeforeAuditMinor: number
  /** Positive = under budget; negative = over budget (after FreightLint audit deductions). */
  varianceAfterAuditMinor: number
  status: BudgetStatus
}

export interface FreightBudgetControlReport {
  currency: CurrencyCode
  monthlyBudgetMinor: number
  monthsEvaluated: number
  totalMonthsSavedByAudit: number
  latestMonth: MonthlyBudgetEvaluation | null
  annualizedInvoicedMinor: number
  annualizedAuditedMinor: number
  annualizedAuditSavingsMinor: number
  months: MonthlyBudgetEvaluation[]
  evidenceStamp: AuditEvidenceStamp
}

/**
 * Evaluates monthly freight spend (gross invoiced vs. FreightLint audited payable) against a
 * configured monthly budget ceiling, highlighting months where audit deductions pulled spend
 * back under budget (`saved_by_audit`) and projecting annualized freight spend & savings.
 */
export function evaluateFreightBudgetControl(params: {
  monthlySeries: MonthlySpendPoint[]
  currency: CurrencyCode
  monthlyBudgetMajor: number
}): FreightBudgetControlReport {
  const { monthlySeries, currency } = params
  const safeBudgetMajor =
    Number.isFinite(params.monthlyBudgetMajor) && params.monthlyBudgetMajor > 0
      ? params.monthlyBudgetMajor
      : 0
  const monthlyBudgetMinor = toMinor(safeBudgetMajor, currency)

  const matchingMonths = monthlySeries.filter((m) => m.currency === currency)

  const months: MonthlyBudgetEvaluation[] = matchingMonths.map((m) => {
    const invoicedUtil =
      monthlyBudgetMinor > 0
        ? Number(((m.invoicedMinor / monthlyBudgetMinor) * 100).toFixed(1))
        : 0
    const auditedUtil =
      monthlyBudgetMinor > 0
        ? Number(((m.auditedPayableMinor / monthlyBudgetMinor) * 100).toFixed(1))
        : 0
    const varianceBefore = monthlyBudgetMinor - m.invoicedMinor
    const varianceAfter = monthlyBudgetMinor - m.auditedPayableMinor

    let status: BudgetStatus = 'no_budget'
    if (monthlyBudgetMinor > 0) {
      if (m.auditedPayableMinor > monthlyBudgetMinor) {
        status = 'over_budget'
      } else if (m.invoicedMinor > monthlyBudgetMinor && m.auditedPayableMinor <= monthlyBudgetMinor) {
        status = 'saved_by_audit'
      } else if (auditedUtil >= 85) {
        status = 'near_limit'
      } else {
        status = 'within_budget'
      }
    }

    return {
      month: m.month,
      currency,
      shipmentCount: m.shipmentCount,
      budgetMinor: monthlyBudgetMinor,
      invoicedMinor: m.invoicedMinor,
      disputedMinor: m.disputedMinor,
      auditedPayableMinor: m.auditedPayableMinor,
      invoicedUtilizationPct: invoicedUtil,
      auditedUtilizationPct: auditedUtil,
      varianceBeforeAuditMinor: varianceBefore,
      varianceAfterAuditMinor: varianceAfter,
      status,
    }
  })

  const totalMonthsSavedByAudit = months.filter((m) => m.status === 'saved_by_audit').length
  const latestMonth = months.length > 0 ? months[months.length - 1]! : null

  const n = months.length
  const avgInvoicedMinor =
    n > 0 ? Math.round(months.reduce((s, m) => s + m.invoicedMinor, 0) / n) : 0
  const avgAuditedMinor =
    n > 0 ? Math.round(months.reduce((s, m) => s + m.auditedPayableMinor, 0) / n) : 0
  const annualizedInvoicedMinor = avgInvoicedMinor * 12
  const annualizedAuditedMinor = avgAuditedMinor * 12
  const annualizedAuditSavingsMinor = Math.max(
    0,
    annualizedInvoicedMinor - annualizedAuditedMinor,
  )

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'freight_budget_control',
    currency,
    monthlyBudgetMinor,
    monthsEvaluated: n,
    totalMonthsSavedByAudit,
    latestMonth: latestMonth?.month ?? 'none',
    latestAuditedMinor: latestMonth?.auditedPayableMinor ?? 0,
  })

  return {
    currency,
    monthlyBudgetMinor,
    monthsEvaluated: n,
    totalMonthsSavedByAudit,
    latestMonth,
    annualizedInvoicedMinor,
    annualizedAuditedMinor,
    annualizedAuditSavingsMinor,
    months,
    evidenceStamp,
  }
}
