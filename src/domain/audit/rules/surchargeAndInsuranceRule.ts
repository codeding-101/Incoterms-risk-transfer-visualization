import type { RulesPack } from '@/rules/types'
import { formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule, PreparedBillLine } from '../types'

const DEFAULT_MAX_SURCHARGE_RATIO_PCT = 45
const DEFAULT_MAX_INSURANCE_RATE_PCT = 0.5

/**
 * R19: Ocean Surcharge Distortion, BAF+EBS Double Fuel-Dip & Marine Cargo Insurance Markup Guard.
 * - 19a: Alerts when combined ocean ancillary surcharges (BAF/LSS/PSS/GRI/CIC/EBS/CAF/WRS, excluding
 *        statutory EU ETS carbon tax) exceed the configured % of base ocean freight on non-All-In bills.
 * - 19b: Blocks simultaneous BAF + EBS fuel double-dipping on the same non-All-In shipment (hard error).
 * - 19c: Flags marine cargo insurance billed at a percentage rate exceeding the market ceiling (default 0.50%).
 */
export const surchargeAndInsuranceRule: AuditRule = {
  id: 'R19_SURCHARGE_AND_INSURANCE_AUDIT',
  category: 'surcharge_insurance',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { shipment, lines } = ctx
    const ccy = shipment.settlementCurrency
    const maxSurchargeRatioPct =
      ctx.ruleThresholds?.maxOceanSurchargeRatioPct ?? DEFAULT_MAX_SURCHARGE_RATIO_PCT
    const maxInsRatePct =
      ctx.ruleThresholds?.maxCargoInsuranceRatePct ?? DEFAULT_MAX_INSURANCE_RATE_PCT

    // 19c. Marine Cargo Insurance rate over-billing check (applies across all modes)
    for (const line of lines) {
      if (line.billedSettlementMinor <= 0) continue
      if (line.normalized.canonicalId !== 'marine_insurance') continue

      if (line.item.unit === 'percentage' && line.item.unitPrice > maxInsRatePct) {
        const excessMinor = Math.round(
          (line.billedSettlementMinor * (line.item.unitPrice - maxInsRatePct)) /
            line.item.unitPrice,
        )
        findings.push({
          id: `R19_INS_RATE_${line.item.id}`,
          ruleId: this.id,
          category: 'surcharge_insurance',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `海运货运险费率偏高 (${line.item.unitPrice}% > ${maxInsRatePct}%)`,
          titleEn: `Elevated Marine Cargo Insurance Rate (${line.item.unitPrice}% > ${maxInsRatePct}% Cap)`,
          detailZh: `「${line.item.rawName}」按 ${line.item.unitPrice}% 收取保费（${formatMoney(line.billedSettlementMinor, ccy)}），显著高于常规 ICC(A) 一切险市场费率区间（0.15%–0.35%，警戒上限 ${maxInsRatePct}%）。建议索要正式保险单核对保司原费率并争取核减溢价约 ${formatMoney(excessMinor, ccy)}。`,
          detailEn: `"${line.item.rawName}" bills ${line.item.unitPrice}% insurance (${formatMoney(line.billedSettlementMinor, ccy)}), exceeding the ${maxInsRatePct}% market reference ceiling (typical ICC(A) All-Risks is 0.15%–0.35%). Request the underlying insurer policy and dispute ~${formatMoney(excessMinor, ccy)} excess.`,
          disputedAmountMinor: Math.max(0, excessMinor),
          evidence: {
            billedRatePct: line.item.unitPrice,
            maxRatePct: maxInsRatePct,
          },
        })
      }
    }

    // 19a & 19b apply to non-All-In ocean shipments (R2 handles All-In surcharge unbundling)
    if (
      ctx.allInPresent ||
      (shipment.transportMode !== 'FCL' && shipment.transportMode !== 'LCL')
    ) {
      return findings
    }

    const bafLines = lines.filter(
      (l) => l.normalized.canonicalId === 'baf_surcharge' && l.billedSettlementMinor > 0,
    )
    const ebsLines = lines.filter(
      (l) => l.normalized.canonicalId === 'ebs_surcharge' && l.billedSettlementMinor > 0,
    )

    // 19b. Stacked BAF + EBS double fuel surcharge blocker
    if (bafLines.length > 0 && ebsLines.length > 0) {
      const bafIds = bafLines.map((l) => l.item.id)
      for (const ebs of ebsLines) {
        findings.push({
          id: `R19_BAF_EBS_STACK_${ebs.item.id}`,
          ruleId: this.id,
          category: 'surcharge_insurance',
          severity: 'error',
          lineItemId: ebs.item.id,
          relatedLineItemIds: bafIds,
          titleZh: `燃油附加费重叠：同时收取 BAF 与 EBS 紧急燃油费`,
          titleEn: `Double Fuel Surcharge: Simultaneous BAF & EBS Billing`,
          detailZh: `本票账单已收取常规燃油附加费 (BAF)，却另行叠加「${ebs.item.rawName}」(${formatMoney(ebs.billedSettlementMinor, ccy)})。BAF 与 EBS 同属船东燃油补偿机制，常规航线不应双重计收，建议全额核减 EBS 或要求出具船东官方同时生效公告。`,
          detailEn: `Invoice already bills standard Bunker Adjustment Factor (BAF) while stacking "${ebs.item.rawName}" (${formatMoney(ebs.billedSettlementMinor, ccy)}). BAF and Emergency Bunker Surcharge (EBS) overlap as fuel recovery mechanisms; credit EBS in full unless carrier tariff explicitly mandates both.`,
          disputedAmountMinor: ebs.billedSettlementMinor,
          evidence: {
            stackedWith: 'baf_surcharge',
          },
        })
      }
    }

    // 19a. Aggregate Ocean Surcharge-to-Base-Freight Ratio Distortion Check
    const baseFreightMinor = lines
      .filter((l) => l.normalized.canonicalId === 'ocean_freight' && l.billedSettlementMinor > 0)
      .reduce((sum, l) => sum + l.billedSettlementMinor, 0)

    if (baseFreightMinor <= 0) return findings

    const surchargeLines: PreparedBillLine[] = lines.filter(
      (l) =>
        l.normalized.entry?.stage === 'main_surcharge' &&
        l.normalized.canonicalId !== 'eu_ets_surcharge' &&
        l.billedSettlementMinor > 0,
    )
    if (surchargeLines.length === 0) return findings

    const totalSurchargeMinor = surchargeLines.reduce(
      (sum, l) => sum + l.billedSettlementMinor,
      0,
    )
    const ratioPct = Number(((totalSurchargeMinor / baseFreightMinor) * 100).toFixed(1))

    if (ratioPct > maxSurchargeRatioPct) {
      const healthyCapMinor = Math.round((baseFreightMinor * maxSurchargeRatioPct) / 100)
      const excessMinor = Math.max(0, totalSurchargeMinor - healthyCapMinor)
      const sorted = [...surchargeLines].sort(
        (a, b) => b.billedSettlementMinor - a.billedSettlementMinor,
      )
      const anchor = sorted[0]!
      const relatedIds = sorted.slice(1).map((l) => l.item.id)
      const names = sorted.map((l) => l.item.rawName).join(' + ')

      findings.push({
        id: `R19_SURCHARGE_RATIO_${anchor.item.id}`,
        ruleId: this.id,
        category: 'surcharge_insurance',
        severity: 'warning',
        lineItemId: anchor.item.id,
        relatedLineItemIds: relatedIds.length > 0 ? relatedIds : undefined,
        titleZh: `海运附加费占比倒挂：合计占基础运费 ${ratioPct}%（超 ${maxSurchargeRatioPct}% 上限）`,
        titleEn: `Ocean Surcharges Equal ${ratioPct}% of Base Freight (> ${maxSurchargeRatioPct}% Ceiling)`,
        detailZh: `本票共收取 ${surchargeLines.length} 项海运附加费（${names}），合计 ${formatMoney(totalSurchargeMinor, ccy)}，占基础海运费 (${formatMoney(baseFreightMinor, ccy)}) 高达 ${ratioPct}%，超出 ${maxSurchargeRatioPct}% 健康警戒线约 ${formatMoney(excessMinor, ccy)}。高度疑似低报基础海运费后通过堆砌 PSS/GRI/CIC/EBS 附加费变相加价，建议核对订舱确认书与船东公开费率。`,
        detailEn: `${surchargeLines.length} ocean surcharges (${names}) total ${formatMoney(totalSurchargeMinor, ccy)} — ${ratioPct}% of base ocean freight (${formatMoney(baseFreightMinor, ccy)}), exceeding the ${maxSurchargeRatioPct}% threshold by ~${formatMoney(excessMinor, ccy)}. Verify against booking confirmation to rule out surcharge stuffing.`,
        disputedAmountMinor: excessMinor,
        isAdvisory: true,
        evidence: {
          surchargeCount: surchargeLines.length,
          ratioPct,
          maxSurchargeRatioPct,
          totalSurchargeMinor,
          baseFreightMinor,
        },
      })
    }

    return findings
  },
}
