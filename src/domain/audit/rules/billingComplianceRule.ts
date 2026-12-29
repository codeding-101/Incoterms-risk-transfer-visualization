import type { CurrencyCode, RulesPack } from '@/rules/types'
import { convertMinorCurrency, formatMoney, toMinor } from '@/domain/primitives/money'
import type {
  AuditContext,
  AuditFinding,
  AuditRule,
  CustomPolicyRule,
  PreparedBillLine,
  ShipmentContext,
} from '../types'

const LONG_PER_DAY_THRESHOLD = 14

function splitPatternTokens(pattern?: string): string[] {
  if (!pattern) return []
  return pattern
    .split(/[|,，;；\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0)
}

function matchesPolicyScope(policy: CustomPolicyRule, shipment: ShipmentContext): boolean {
  if (policy.transportMode && shipment.transportMode !== policy.transportMode) return false
  if (policy.originPortCode?.trim()) {
    if ((shipment.originPortCode ?? '').trim().toUpperCase() !== policy.originPortCode.trim().toUpperCase()) {
      return false
    }
  }
  const fwdTokens = splitPatternTokens(policy.forwarderPattern)
  if (fwdTokens.length > 0) {
    const fwd = (shipment.forwarderName ?? '').toLowerCase()
    if (!fwdTokens.some((tok) => fwd.includes(tok))) return false
  }
  return true
}

function matchesPolicyLine(policy: CustomPolicyRule, line: PreparedBillLine): boolean {
  const canonicalTarget = policy.canonicalId?.trim() || ''
  const keywords = splitPatternTokens(policy.keywordPattern)
  if (!canonicalTarget && keywords.length === 0) return false
  if (canonicalTarget && line.normalized.canonicalId === canonicalTarget) return true
  if (keywords.length > 0) {
    const rawLower = line.item.rawName.toLowerCase()
    if (keywords.some((kw) => rawLower.includes(kw))) return true
  }
  return false
}

function capToSettlementMinor(
  limitAmount: number,
  limitCurrency: CurrencyCode,
  shipment: ShipmentContext,
): number {
  const capOrig = toMinor(limitAmount, limitCurrency)
  if (limitCurrency === shipment.settlementCurrency) return capOrig
  const fx = shipment.benchmarkFxRates[limitCurrency] ?? 1
  return convertMinorCurrency(capOrig, limitCurrency, shipment.settlementCurrency, fx > 0 ? fx : 1)
}

/**
 * R18: Billing Compliance, Split-Line Cap-Evasion & Unauthorized Penalty Firewall.
 * - 18a: Blocks unauthorized late-payment interest / finance penalty charges on disputed or commercial bills.
 * - 18b: Detects split-line cap evasion ("smurfing") where a forwarder splits a charge across 2+ lines
 *        each under an R14 MAX_LINE_TOTAL ceiling while their combined sum breaches the cap.
 * - 18c: Flags unverified long-duration `per_day` charges (> 14 days) lacking D&D day-by-day verification.
 */
export const billingComplianceRule: AuditRule = {
  id: 'R18_BILLING_COMPLIANCE_AUDIT',
  category: 'billing_compliance',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { shipment, lines } = ctx
    const ccy = shipment.settlementCurrency

    // 18a & 18c: Line-level unauthorized late interest & unverified long-duration per_day check
    for (const line of lines) {
      if (line.billedSettlementMinor <= 0) continue
      const cid = line.normalized.canonicalId

      if (cid === 'late_payment_interest') {
        findings.push({
          id: `R18_LATE_INTEREST_${line.item.id}`,
          ruleId: this.id,
          category: 'billing_compliance',
          severity: 'error',
          lineItemId: line.item.id,
          titleZh: `未经授权加收逾期利息 / 滞纳金（${line.item.rawName}）`,
          titleEn: `Unauthorized Late-Payment Interest / Finance Penalty (${line.item.rawName})`,
          detailZh: `账单加收「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, ccy)})。在账单尚未核对确认、处于异议期或双方月结信用账期内，货代不得单方面加收滞纳金或资金占用费，建议全额核减。`,
          detailEn: `Invoice bills "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, ccy)}). Unilateral late-payment interest or finance charges are improper while an invoice is under audit/dispute or within agreed credit terms.`,
          disputedAmountMinor: line.billedSettlementMinor,
          evidence: { chargeId: cid },
        })
        continue
      }

      const longPerDayDays = ctx.ruleThresholds?.longPerDayThresholdDays ?? LONG_PER_DAY_THRESHOLD
      if (line.item.unit === 'per_day' && line.item.quantity > longPerDayDays) {
        findings.push({
          id: `R18_LONG_PER_DAY_${line.item.id}`,
          ruleId: this.id,
          category: 'billing_compliance',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `超长天数按日计费待逐日核验（${line.item.quantity} 天）`,
          titleEn: `Extended Per-Day Charge Requires Day-by-Day Verification (${line.item.quantity} days)`,
          detailZh: `「${line.item.rawName}」按 ${line.item.quantity} 天计费（${formatMoney(line.billedSettlementMinor, ccy)}，超出 ${longPerDayDays} 天警戒线）。建议在「D&D 逐日核查台」核实免费期、周末假日顺延及船东/码头未放行豁免天数，避免按全额粗算多付。`,
          detailEn: `"${line.item.rawName}" bills ${line.item.quantity} day(s) (${formatMoney(line.billedSettlementMinor, ccy)}, > ${longPerDayDays}d threshold). Verify free time, holiday skips, and FMC availability in the D&D Workbench before approving.`,
          disputedAmountMinor: 0,
          isAdvisory: true,
          evidence: {
            billedDays: line.item.quantity,
            thresholdDays: longPerDayDays,
          },
        })
      }
    }

    // 18b: Anti-Smurfing Split-Line Evasion against active R14 MAX_LINE_TOTAL policies
    const maxTotalPolicies = ctx.customPolicies.filter(
      (p) =>
        p.enabled &&
        p.action === 'MAX_LINE_TOTAL' &&
        p.limitAmount !== undefined &&
        Number.isFinite(p.limitAmount) &&
        p.limitAmount > 0 &&
        matchesPolicyScope(p, shipment),
    )

    for (const policy of maxTotalPolicies) {
      const limitCcy: CurrencyCode = policy.limitCurrency ?? ccy
      const capMinor = capToSettlementMinor(policy.limitAmount!, limitCcy, shipment)
      if (capMinor <= 0) continue

      const matchingLines = lines.filter(
        (l) => l.billedSettlementMinor > 0 && matchesPolicyLine(policy, l),
      )
      if (matchingLines.length < 2) continue

      // Trigger only when EVERY individual line stayed <= cap (evading per-line R14) yet combined > cap!
      const allIndividuallyUnderCap = matchingLines.every(
        (l) => l.billedSettlementMinor <= capMinor,
      )
      if (!allIndividuallyUnderCap) continue

      const combinedMinor = matchingLines.reduce((sum, l) => sum + l.billedSettlementMinor, 0)
      if (combinedMinor <= capMinor) continue

      const excessMinor = combinedMinor - capMinor
      const lastLine = matchingLines[matchingLines.length - 1]!
      const cappedDispute = Math.min(lastLine.billedSettlementMinor, excessMinor)

      findings.push({
        id: `R18_SPLIT_EVASION_${policy.id}_${lastLine.item.id}`,
        ruleId: this.id,
        category: 'billing_compliance',
        severity: 'error',
        lineItemId: lastLine.item.id,
        relatedLineItemIds: matchingLines.map((l) => l.item.id),
        titleZh: `疑似拆分行规避企业限额「${policy.name}」（合并超标 ${formatMoney(excessMinor, ccy)}）`,
        titleEn: `Split-Line Cap Evasion Detected Against Policy "${policy.name}" (+${formatMoney(excessMinor, ccy)})`,
        detailZh: `账单将命中红线「${policy.name}」的费用拆分为 ${matchingLines.length} 行（单行均低于限额 ${formatMoney(capMinor, ccy)}），但合并实收高达 ${formatMoney(combinedMinor, ccy)}，超出限额 ${formatMoney(excessMinor, ccy)}，疑似拆分规避单行封顶，建议核减。`,
        detailEn: `Charge governed by "${policy.name}" was split across ${matchingLines.length} lines (each under the ${formatMoney(capMinor, ccy)} line cap), but their combined total is ${formatMoney(combinedMinor, ccy)} — exceeding the ceiling by ${formatMoney(excessMinor, ccy)}.`,
        disputedAmountMinor: cappedDispute,
        evidence: {
          policyId: policy.id,
          splitLineCount: matchingLines.length,
          capSettlementMinor: capMinor,
          combinedSettlementMinor: combinedMinor,
          excessMinor,
        },
      })
    }

    return findings
  },
}
