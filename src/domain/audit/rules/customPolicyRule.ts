import type { CurrencyCode, RulesPack } from '@/rules/types'
import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
  toMinor,
} from '@/domain/primitives/money'
import type {
  AuditContext,
  AuditFinding,
  AuditRule,
  CustomPolicyRule,
  PreparedBillLine,
  ShipmentContext,
} from '../types'

function splitTokens(pattern?: string): string[] {
  if (!pattern) return []
  return pattern
    .split(/[|,，;；\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0)
}

function matchesShipmentScope(policy: CustomPolicyRule, shipment: ShipmentContext): boolean {
  if (policy.transportMode && shipment.transportMode !== policy.transportMode) {
    return false
  }
  if (policy.originPortCode?.trim()) {
    const targetPort = policy.originPortCode.trim().toUpperCase()
    if ((shipment.originPortCode ?? '').trim().toUpperCase() !== targetPort) {
      return false
    }
  }
  const fwdTokens = splitTokens(policy.forwarderPattern)
  if (fwdTokens.length > 0) {
    const fwd = (shipment.forwarderName ?? '').toLowerCase()
    if (!fwdTokens.some((tok) => fwd.includes(tok))) {
      return false
    }
  }
  return true
}

function matchesLineTarget(policy: CustomPolicyRule, line: PreparedBillLine): boolean {
  const canonicalTarget = policy.canonicalId?.trim() || ''
  const keywords = splitTokens(policy.keywordPattern)

  if (!canonicalTarget && keywords.length === 0) {
    // Broad threshold policies can apply to every positive line item;
    // block / unit-cap policies require at least a canonical target or keyword filter to avoid false floods.
    return policy.action === 'REQUIRE_APPROVAL_OVER' || policy.action === 'MAX_LINE_TOTAL'
  }

  if (canonicalTarget && line.normalized.canonicalId === canonicalTarget) {
    return true
  }
  if (keywords.length > 0) {
    const rawLower = line.item.rawName.toLowerCase()
    if (keywords.some((kw) => rawLower.includes(kw))) {
      return true
    }
  }
  return false
}

function resolveCapToSettlementMinor(
  limitAmount: number,
  limitCurrency: CurrencyCode,
  line: PreparedBillLine,
  shipment: ShipmentContext,
): number {
  const capMinorOrig = toMinor(limitAmount, limitCurrency)
  if (limitCurrency === shipment.settlementCurrency) return capMinorOrig

  const fx =
    limitCurrency === line.item.currency
      ? line.effectiveFxRate
      : shipment.benchmarkFxRates[limitCurrency] ?? 1
  return convertMinorCurrency(
    capMinorOrig,
    limitCurrency,
    shipment.settlementCurrency,
    fx > 0 ? fx : 1,
  )
}

/**
 * R14: User-Defined Enterprise Audit Redline / Policy Rules Engine.
 * Evaluates declarative company-specific compliance policies (zero arbitrary code execution)
 * using exact BigInt fixed-point currency arithmetic across Single Bill and Monthly SOA audits.
 */
export const customPolicyRule: AuditRule = {
  id: 'R14_CUSTOM_POLICY',
  category: 'custom_policy',

  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const activePolicies = ctx.customPolicies.filter(
      (p) => p.enabled && matchesShipmentScope(p, ctx.shipment),
    )
    if (activePolicies.length === 0) return []

    const findings: AuditFinding[] = []
    const settlementCcy = ctx.shipment.settlementCurrency

    for (const policy of activePolicies) {
      const limitCcy: CurrencyCode = policy.limitCurrency ?? settlementCcy
      const isAdvisory = policy.severity === 'advisory'
      const noteSuffixZh = policy.policyNote?.trim() ? `（内控依据：${policy.policyNote.trim()}）` : ''
      const noteSuffixEn = policy.policyNote?.trim() ? ` (Policy Ref: ${policy.policyNote.trim()})` : ''

      for (const line of ctx.lines) {
        if (line.billedSettlementMinor <= 0) continue
        if (!matchesLineTarget(policy, line)) continue

        if (policy.action === 'BLOCK_CHARGE') {
          findings.push({
            id: `R14-BLOCK-${policy.id}-${line.item.id}`,
            ruleId: this.id,
            category: this.category,
            severity: policy.severity,
            lineItemId: line.item.id,
            titleZh: `命中企业红线「${policy.name}」：禁止收取 "${line.item.rawName}"`,
            titleEn: `Company Policy "${policy.name}": Blocked Charge "${line.item.rawName}"`,
            detailZh: `该费用项 "${line.item.rawName}"（折合 ${formatMoney(line.billedSettlementMinor, settlementCcy)}）触犯企业自定义禁收红线「${policy.name}」，建议整项核减驳回${noteSuffixZh}。`,
            detailEn: `Charge "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCcy)}) violates company block policy "${policy.name}" and should be rejected in full${noteSuffixEn}.`,
            disputedAmountMinor: line.billedSettlementMinor,
            isAdvisory,
            evidence: {
              policyId: policy.id,
              policyAction: policy.action,
              billedSettlementMinor: line.billedSettlementMinor,
            },
          })
          continue
        }

        if (policy.action === 'MAX_UNIT_PRICE') {
          if (policy.limitAmount === undefined || !Number.isFinite(policy.limitAmount) || policy.limitAmount < 0) {
            continue
          }

          let excessSettlementMinor = 0
          let billedUnitDisplay = ''
          let capUnitDisplay = ''

          if (limitCcy === line.item.currency) {
            const capOrigMinor = toMinor(policy.limitAmount, limitCcy)
            if (line.unitPriceMinor <= capOrigMinor) continue
            const diffPerUnit = line.unitPriceMinor - capOrigMinor
            const excessOrig = multiplyMinorByQuantity(diffPerUnit, Math.max(0, line.item.quantity))
            excessSettlementMinor = convertMinorCurrency(
              excessOrig,
              line.item.currency,
              settlementCcy,
              line.effectiveFxRate,
            )
            billedUnitDisplay = formatMoney(line.unitPriceMinor, line.item.currency)
            capUnitDisplay = formatMoney(capOrigMinor, limitCcy)
          } else {
            const billedUnitSettlement = convertMinorCurrency(
              line.unitPriceMinor,
              line.item.currency,
              settlementCcy,
              line.effectiveFxRate,
            )
            const capUnitSettlement = resolveCapToSettlementMinor(
              policy.limitAmount,
              limitCcy,
              line,
              ctx.shipment,
            )
            if (billedUnitSettlement <= capUnitSettlement) continue
            const diffPerUnit = billedUnitSettlement - capUnitSettlement
            excessSettlementMinor = multiplyMinorByQuantity(diffPerUnit, Math.max(0, line.item.quantity))
            billedUnitDisplay = formatMoney(billedUnitSettlement, settlementCcy)
            capUnitDisplay = `${formatMoney(toMinor(policy.limitAmount, limitCcy), limitCcy)} (≈ ${formatMoney(capUnitSettlement, settlementCcy)})`
          }

          const cappedDispute = Math.min(line.billedSettlementMinor, Math.max(0, excessSettlementMinor))
          if (cappedDispute <= 0) continue

          findings.push({
            id: `R14-UNIT-${policy.id}-${line.item.id}`,
            ruleId: this.id,
            category: this.category,
            severity: policy.severity,
            lineItemId: line.item.id,
            titleZh: `命中企业红线「${policy.name}」：单价超封顶上限`,
            titleEn: `Company Policy "${policy.name}": Unit Price Exceeds Cap`,
            detailZh: `费用 "${line.item.rawName}" 实收单价 ${billedUnitDisplay} 超过企业限价上限 ${capUnitDisplay}（数量 ${line.item.quantity}），超标部分折合 ${formatMoney(cappedDispute, settlementCcy)}${noteSuffixZh}。`,
            detailEn: `Charge "${line.item.rawName}" unit price ${billedUnitDisplay} exceeds company cap ${capUnitDisplay} (qty ${line.item.quantity}); overage is ${formatMoney(cappedDispute, settlementCcy)}${noteSuffixEn}.`,
            disputedAmountMinor: cappedDispute,
            isAdvisory,
            evidence: {
              policyId: policy.id,
              policyAction: policy.action,
              limitAmount: policy.limitAmount,
              limitCurrency: limitCcy,
              disputedAmountMinor: cappedDispute,
            },
          })
          continue
        }

        if (policy.action === 'MAX_LINE_TOTAL') {
          if (policy.limitAmount === undefined || !Number.isFinite(policy.limitAmount) || policy.limitAmount < 0) {
            continue
          }
          const capSettlementMinor = resolveCapToSettlementMinor(
            policy.limitAmount,
            limitCcy,
            line,
            ctx.shipment,
          )
          if (line.billedSettlementMinor <= capSettlementMinor) continue
          const excess = line.billedSettlementMinor - capSettlementMinor

          findings.push({
            id: `R14-TOTAL-${policy.id}-${line.item.id}`,
            ruleId: this.id,
            category: this.category,
            severity: policy.severity,
            lineItemId: line.item.id,
            titleZh: `命中企业红线「${policy.name}」：单行总额超限额`,
            titleEn: `Company Policy "${policy.name}": Line Total Exceeds Ceiling`,
            detailZh: `费用 "${line.item.rawName}" 实收 ${formatMoney(line.billedSettlementMinor, settlementCcy)}，超出企业单行限额 ${formatMoney(capSettlementMinor, settlementCcy)}，建议核减超额部分 ${formatMoney(excess, settlementCcy)}${noteSuffixZh}。`,
            detailEn: `Charge "${line.item.rawName}" billed at ${formatMoney(line.billedSettlementMinor, settlementCcy)} exceeds company line ceiling ${formatMoney(capSettlementMinor, settlementCcy)} by ${formatMoney(excess, settlementCcy)}${noteSuffixEn}.`,
            disputedAmountMinor: excess,
            isAdvisory,
            evidence: {
              policyId: policy.id,
              policyAction: policy.action,
              capSettlementMinor,
              billedSettlementMinor: line.billedSettlementMinor,
            },
          })
          continue
        }

        if (policy.action === 'REQUIRE_APPROVAL_OVER') {
          if (policy.limitAmount === undefined || !Number.isFinite(policy.limitAmount) || policy.limitAmount <= 0) {
            continue
          }
          const thresholdMinor = resolveCapToSettlementMinor(
            policy.limitAmount,
            limitCcy,
            line,
            ctx.shipment,
          )
          if (line.billedSettlementMinor < thresholdMinor) continue

          findings.push({
            id: `R14-APPR-${policy.id}-${line.item.id}`,
            ruleId: this.id,
            category: this.category,
            severity: policy.severity,
            lineItemId: line.item.id,
            titleZh: `企业内控审批提醒「${policy.name}」：大额费用需复核签批`,
            titleEn: `Approval Gate "${policy.name}": High-Value Charge Review`,
            detailZh: `费用 "${line.item.rawName}" 实收 ${formatMoney(line.billedSettlementMinor, settlementCcy)} 已达到企业签批阈值 ${formatMoney(thresholdMinor, settlementCcy)}，付款前须附业务/财务负责人书面审批${noteSuffixZh}。`,
            detailEn: `Charge "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCcy)}) meets or exceeds approval threshold ${formatMoney(thresholdMinor, settlementCcy)} and requires management sign-off before settlement${noteSuffixEn}.`,
            disputedAmountMinor: 0,
            isAdvisory,
            evidence: {
              policyId: policy.id,
              policyAction: policy.action,
              thresholdMinor,
              billedSettlementMinor: line.billedSettlementMinor,
            },
          })
        }
      }
    }

    return findings
  },
}
