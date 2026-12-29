import {
  computeFxMarkupBps,
  convertMinorCurrency,
  formatMoney,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const DEFAULT_FX_MARKUP_THRESHOLD_BPS = 150 // 1.50%
const SEVERE_FX_MARKUP_BPS = 300 // 3.00%

/**
 * R5: Detects hidden exchange-rate markups when foreign-currency freight items
 * are converted to the settlement currency above the benchmark FX rate.
 */
export const fxMarkupRule: AuditRule = {
  id: 'R5_FX_MARKUP',
  category: 'fx',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { settlementCurrency, benchmarkFxRates } = ctx.shipment
    const thresholdBps =
      ctx.shipment.fxMarkupThresholdBps ??
      ctx.ruleThresholds?.fxMarkupThresholdBps ??
      DEFAULT_FX_MARKUP_THRESHOLD_BPS
    const severeBps = Math.max(
      thresholdBps,
      ctx.ruleThresholds?.fxSevereMarkupBps ?? SEVERE_FX_MARKUP_BPS,
    )

    for (const line of ctx.lines) {
      if (line.billedOriginalMinor <= 0) continue
      const { item } = line
      if (item.currency === settlementCurrency) continue
      if (item.billedFxRate === undefined || item.billedFxRate <= 0) continue

      const benchmarkRate = benchmarkFxRates[item.currency]
      if (benchmarkRate === undefined || benchmarkRate <= 0) continue

      const markupBps = computeFxMarkupBps(item.billedFxRate, benchmarkRate)
      if (markupBps <= thresholdBps) continue

      const fairSettlementMinor = convertMinorCurrency(
        line.billedOriginalMinor,
        item.currency,
        settlementCurrency,
        benchmarkRate,
      )
      const billedAtLineFxMinor = convertMinorCurrency(
        line.billedOriginalMinor,
        item.currency,
        settlementCurrency,
        item.billedFxRate,
      )
      const markupMinor = Math.max(0, billedAtLineFxMinor - fairSettlementMinor)
      const markupPct = (markupBps / 100).toFixed(2)

      findings.push({
        id: `R5_FX_${item.id}`,
        ruleId: this.id,
        category: 'fx',
        severity: markupBps >= severeBps ? 'error' : 'warning',
        lineItemId: item.id,
        titleZh: `结算汇率暗扣 (+${markupPct}%)`,
        titleEn: `Excessive FX Markup (+${markupPct}%)`,
        detailZh: `「${item.rawName}」(${formatMoney(line.billedOriginalMinor, item.currency)}) 账单结算汇率为 ${item.billedFxRate}，高于基准参考汇率 ${benchmarkRate} 约 ${markupPct}%（${markupBps} bps），额外产生隐性汇差 ${formatMoney(markupMinor, settlementCurrency)}。`,
        detailEn: `"${item.rawName}" (${formatMoney(line.billedOriginalMinor, item.currency)}) uses FX rate ${item.billedFxRate} vs benchmark ${benchmarkRate} (+${markupPct}% / ${markupBps} bps), adding ${formatMoney(markupMinor, settlementCurrency)} in hidden FX markup.`,
        disputedAmountMinor: markupMinor,
        evidence: {
          billedFxRate: item.billedFxRate,
          benchmarkRate,
          markupBps,
          fairSettlementMinor,
        },
      })
    }

    return findings
  },
}
