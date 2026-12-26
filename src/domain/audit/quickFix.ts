import {
  fromMinor,
  multiplyMinorByQuantity,
  toMinor,
} from '@/domain/primitives/money'
import type { AuditFinding, BillLineItem, ShipmentContext } from './types'

export interface QuickFixSuggestion {
  findingId: string
  actionKind: 'FIX_ARITHMETIC' | 'FIX_UNIT_PER_BL' | 'FIX_FX_TO_BENCHMARK' | 'REMOVE_DUPLICATE_LINE'
  labelZh: string
  labelEn: string
}

/**
 * Determines whether a deterministic, unambiguous 1-click Quick-Fix exists for an audit finding
 * (ESLint `--fix` style remediation for freight invoices).
 */
export function getQuickFixSuggestion(
  finding: AuditFinding,
  shipment: ShipmentContext,
  billItems: BillLineItem[],
): QuickFixSuggestion | null {
  const line = billItems.find((b) => b.id === finding.lineItemId)
  if (!line) return null

  if (finding.ruleId === 'R1_ARITHMETIC') {
    return {
      findingId: finding.id,
      actionKind: 'FIX_ARITHMETIC',
      labelZh: '一键重算原币/折合额',
      labelEn: 'Fix Math',
    }
  }

  if (finding.ruleId === 'R3_UNIT_MISMATCH' && shipment.blCount > 0) {
    return {
      findingId: finding.id,
      actionKind: 'FIX_UNIT_PER_BL',
      labelZh: `改为按票 ×${shipment.blCount}`,
      labelEn: `Fix to Per B/L ×${shipment.blCount}`,
    }
  }

  if (finding.ruleId === 'R5_FX_MARKUP') {
    const bench = shipment.benchmarkFxRates[line.currency]
    if (bench && bench > 0) {
      return {
        findingId: finding.id,
        actionKind: 'FIX_FX_TO_BENCHMARK',
        labelZh: `调回基准汇率 ${bench}`,
        labelEn: `Reset FX to ${bench}`,
      }
    }
  }

  if (finding.ruleId === 'R2_DUPLICATE' && finding.severity === 'error') {
    return {
      findingId: finding.id,
      actionKind: 'REMOVE_DUPLICATE_LINE',
      labelZh: '剔除重复费用行',
      labelEn: 'Remove Duplicate',
    }
  }

  return null
}

/**
 * Purely applies a deterministic Quick-Fix to a copy of `billItems` without mutating inputs.
 */
export function applyQuickFix(
  finding: AuditFinding,
  shipment: ShipmentContext,
  billItems: BillLineItem[],
): BillLineItem[] {
  const suggestion = getQuickFixSuggestion(finding, shipment, billItems)
  if (!suggestion) return billItems

  if (suggestion.actionKind === 'REMOVE_DUPLICATE_LINE') {
    return billItems.filter((item) => item.id !== finding.lineItemId)
  }

  return billItems.map((item) => {
    if (item.id !== finding.lineItemId) return item

    if (suggestion.actionKind === 'FIX_ARITHMETIC') {
      const expectedOrigMinor = multiplyMinorByQuantity(
        toMinor(item.unitPrice, item.currency),
        item.quantity,
      )
      return {
        ...item,
        billedAmount: fromMinor(expectedOrigMinor, item.currency),
        billedSettlementAmount: undefined,
      }
    }

    if (suggestion.actionKind === 'FIX_UNIT_PER_BL') {
      const blQty = Math.max(1, shipment.blCount)
      const expectedOrigMinor = multiplyMinorByQuantity(
        toMinor(item.unitPrice, item.currency),
        blQty,
      )
      return {
        ...item,
        unit: 'per_bl',
        quantity: blQty,
        billedAmount: fromMinor(expectedOrigMinor, item.currency),
        billedSettlementAmount: undefined,
      }
    }

    if (suggestion.actionKind === 'FIX_FX_TO_BENCHMARK') {
      const bench = shipment.benchmarkFxRates[item.currency]
      if (!bench || bench <= 0) return item
      return {
        ...item,
        billedFxRate: bench,
        billedSettlementAmount: undefined,
      }
    }

    return item
  })
}

/**
 * Counts how many findings in a report have deterministic 1-click Quick-Fix suggestions.
 */
export function getFixableFindings(
  findings: AuditFinding[],
  shipment: ShipmentContext,
  billItems: BillLineItem[],
): AuditFinding[] {
  return findings.filter((f) => getQuickFixSuggestion(f, shipment, billItems) !== null)
}

/**
 * Purely applies all deterministic Quick-Fixes (R1 math -> R3 unit -> R5 FX -> R2 duplicate removal)
 * in a safe dependency order so overlapping fixes on the same row never conflict.
 */
export function applyAllQuickFixes(
  findings: AuditFinding[],
  shipment: ShipmentContext,
  billItems: BillLineItem[],
): { items: BillLineItem[]; appliedCount: number } {
  const priority: Record<QuickFixSuggestion['actionKind'], number> = {
    FIX_UNIT_PER_BL: 1,
    FIX_ARITHMETIC: 2,
    FIX_FX_TO_BENCHMARK: 3,
    REMOVE_DUPLICATE_LINE: 4,
  }

  const actionable = findings
    .map((f) => ({ finding: f, fix: getQuickFixSuggestion(f, shipment, billItems) }))
    .filter((x): x is { finding: AuditFinding; fix: QuickFixSuggestion } => x.fix !== null)
    .sort((a, b) => priority[a.fix.actionKind] - priority[b.fix.actionKind])

  let current = billItems.map((b) => ({ ...b }))
  const appliedKeys = new Set<string>()
  let appliedCount = 0

  for (const { finding, fix } of actionable) {
    // Avoid applying the exact same fix kind twice to the same line
    const dedupKey = `${finding.lineItemId}::${fix.actionKind}`
    if (appliedKeys.has(dedupKey)) continue
    if (!current.some((b) => b.id === finding.lineItemId)) continue

    current = applyQuickFix(finding, shipment, current)
    appliedKeys.add(dedupKey)
    appliedCount += 1
  }

  return { items: current, appliedCount }
}
