import { convertMinorCurrency, formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

/**
 * R1: Verifies line-level arithmetic (unitPrice * quantity == billedAmount)
 * and currency conversion arithmetic (billedAmount * billedFxRate == billedSettlementAmount).
 */
export const arithmeticRule: AuditRule = {
  id: 'R1_ARITHMETIC',
  category: 'arithmetic',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { settlementCurrency } = ctx.shipment
    const toleranceMinor = Math.max(0, ctx.ruleThresholds?.arithmeticToleranceMinor ?? 0)

    for (const line of ctx.lines) {
      const { item } = line

      // Percentage-billed lines (e.g. 0.85% marine insurance, 25% FSC, 6% VAT) store the rate %
      // in `unitPrice` while `billedAmount` is applied to an external base (cargo value / freight).
      if (
        item.unit !== 'percentage' &&
        Math.abs(line.billedOriginalMinor - line.expectedOriginalMinor) > toleranceMinor
      ) {
        const diffOrigMinor = line.billedOriginalMinor - line.expectedOriginalMinor
        const overchargeSettlementMinor =
          diffOrigMinor > 0
            ? convertMinorCurrency(diffOrigMinor, item.currency, settlementCurrency, line.effectiveFxRate)
            : 0

        findings.push({
          id: `R1_ORIG_${item.id}`,
          ruleId: this.id,
          category: 'arithmetic',
          severity: diffOrigMinor > 0 ? 'error' : 'warning',
          lineItemId: item.id,
          titleZh: diffOrigMinor > 0 ? '原币种金额计算偏高' : '原币种金额计算不一致',
          titleEn: diffOrigMinor > 0 ? 'Line Arithmetic Overcharge' : 'Line Arithmetic Mismatch',
          detailZh: `「${item.rawName}」按单价 ${formatMoney(line.unitPriceMinor, item.currency)} × 数量 ${item.quantity} 应为 ${formatMoney(line.expectedOriginalMinor, item.currency)}，账单实列 ${formatMoney(line.billedOriginalMinor, item.currency)}。`,
          detailEn: `"${item.rawName}": ${formatMoney(line.unitPriceMinor, item.currency)} × ${item.quantity} should equal ${formatMoney(line.expectedOriginalMinor, item.currency)}, but invoice bills ${formatMoney(line.billedOriginalMinor, item.currency)}.`,
          disputedAmountMinor: overchargeSettlementMinor,
          evidence: {
            expectedOriginalMinor: line.expectedOriginalMinor,
            billedOriginalMinor: line.billedOriginalMinor,
          },
        })
      }

      if (
        item.billedSettlementAmount !== undefined &&
        Math.abs(line.billedSettlementMinor - line.expectedSettlementMinor) > toleranceMinor
      ) {
        const diffSettle = line.billedSettlementMinor - line.expectedSettlementMinor
        findings.push({
          id: `R1_SETTLE_${item.id}`,
          ruleId: this.id,
          category: 'arithmetic',
          severity: diffSettle > 0 ? 'error' : 'warning',
          lineItemId: item.id,
          titleZh: diffSettle > 0 ? '折算本币金额偏高' : '折算本币金额不一致',
          titleEn: diffSettle > 0 ? 'Settlement Conversion Overcharge' : 'Settlement Conversion Mismatch',
          detailZh: `「${item.rawName}」原币金额 ${formatMoney(line.billedOriginalMinor, item.currency)} 按账单汇率 ${line.effectiveFxRate} 应折合 ${formatMoney(line.expectedSettlementMinor, settlementCurrency)}，账单实列 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}。`,
          detailEn: `"${item.rawName}": ${formatMoney(line.billedOriginalMinor, item.currency)} at FX ${line.effectiveFxRate} should convert to ${formatMoney(line.expectedSettlementMinor, settlementCurrency)}, but invoice lists ${formatMoney(line.billedSettlementMinor, settlementCurrency)}.`,
          disputedAmountMinor: diffSettle > 0 ? diffSettle : 0,
          evidence: {
            expectedSettlementMinor: line.expectedSettlementMinor,
            billedSettlementMinor: line.billedSettlementMinor,
            billedFxRate: line.effectiveFxRate,
          },
        })
      }
    }

    return findings
  },
}
