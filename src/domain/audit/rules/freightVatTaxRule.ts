import { formatMoney } from '@/domain/primitives/money'
import type { RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const STATUTORY_LOGISTICS_VAT_MAX_PCT = 9

/**
 * R13: International Freight VAT-Exemption & Bogus Tax-Point Firewall.
 * - 13a: Flags illegal goods-rate VAT (> 9%, e.g. 13%) applied to freight/logistics services (hard error).
 * - 13b: Flags tax-point / VAT surcharges slapped onto 0% VAT-exempt international ocean/air freight
 *        (citing China Circular Caishui [2016] No. 36 & EU/UK 0% export freight rules).
 */
export const freightVatTaxRule: AuditRule = {
  id: 'R13_FREIGHT_VAT_TAX_AUDIT',
  category: 'tax_vat',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { settlementCurrency } = ctx.shipment

    const hasMainIntlFreight = ctx.lines.some(
      (l) =>
        l.normalized.canonicalId === 'ocean_freight' ||
        l.normalized.canonicalId === 'ocean_freight_all_in' ||
        l.normalized.canonicalId === 'air_freight',
    )
    const hasDomesticTaxableService = ctx.lines.some(
      (l) =>
        l.normalized.canonicalId === 'trucking_origin' ||
        l.normalized.canonicalId === 'lcl_warehouse_in' ||
        l.normalized.canonicalId === 'dest_delivery',
    )

    for (const line of ctx.lines) {
      if (line.normalized.canonicalId !== 'freight_vat_tax') continue
      if (line.billedSettlementMinor <= 0) continue

      // 13a. Illegal goods-rate VAT (> statutory logistics cap, e.g. 13%) on logistics service
      const maxVatPct = ctx.ruleThresholds?.maxLogisticsVatPct ?? STATUTORY_LOGISTICS_VAT_MAX_PCT
      if (line.item.unit === 'percentage' && line.item.unitPrice > maxVatPct) {
        const excessMinor = Math.round(
          (line.billedSettlementMinor * (line.item.unitPrice - maxVatPct)) /
            line.item.unitPrice,
        )
        findings.push({
          id: `R13_EXCESS_RATE_${line.item.id}`,
          ruleId: this.id,
          category: 'tax_vat',
          severity: 'error',
          lineItemId: line.item.id,
          titleZh: `物流税率超法定上限 (${line.item.unitPrice}% > ${maxVatPct}%)`,
          titleEn: `Excessive Logistics VAT Rate (${line.item.unitPrice}% > ${maxVatPct}% Statutory Cap)`,
          detailZh: `「${line.item.rawName}」按 ${line.item.unitPrice}% 收取税费（${formatMoney(line.billedSettlementMinor, settlementCurrency)}），超出物流/运输服务法定最高税率（代理 6% / 上限 ${maxVatPct}%）。建议按法定税率或国际货运免税政策重核，仅超税率部分即多收 ${formatMoney(excessMinor, settlementCurrency)}。`,
          detailEn: `"${line.item.rawName}" bills ${line.item.unitPrice}% tax (${formatMoney(line.billedSettlementMinor, settlementCurrency)}), exceeding the statutory logistics/transport VAT cap (${maxVatPct}%). At least ${formatMoney(excessMinor, settlementCurrency)} is strictly overcharged.`,
          disputedAmountMinor: Math.max(0, excessMinor),
          evidence: {
            billedTaxPct: line.item.unitPrice,
            maxLogisticsVatPct: maxVatPct,
          },
        })
        continue
      }

      // 13b. Tax-point / VAT surcharge applied on VAT-exempt international freight
      if (hasMainIntlFreight || !hasDomesticTaxableService) {
        findings.push({
          id: `R13_INTL_EXEMPT_${line.item.id}`,
          ruleId: this.id,
          category: 'tax_vat',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `国际海/空运免征增值税：疑似违规加收税点 / 开票费`,
          titleEn: `VAT / Tax Surcharge on Zero-Rated International Freight`,
          detailZh: `依据《财税〔2016〕36号》及国际出口货运零税率惯例，国际货物运输代理服务免征增值税（0% 普票）。本票账单额外加收「${line.item.rawName}」${formatMoney(line.billedSettlementMinor, settlementCurrency)}，若未涉及需开具 6%/9% 可抵扣专票的国内陆运/仓储段，建议要求全额取消此税点。`,
          detailEn: `International freight forwarding & export carriage are VAT-exempt / zero-rated (China Circular Caishui [2016] No. 36 / EU Art. 146). "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) should be removed unless strictly isolated to domestic VAT-deductible trucking/warehousing with a valid VAT Special Invoice.`,
          disputedAmountMinor: line.billedSettlementMinor,
          evidence: {
            hasMainIntlFreight,
            hasDomesticTaxableService,
          },
        })
      }
    }

    return findings
  },
}
