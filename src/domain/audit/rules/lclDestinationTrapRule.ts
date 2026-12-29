import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { CurrencyCode, IncotermCode, RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule, PreparedBillLine } from '../types'

const SELLER_MAIN_CARRIAGE_TERMS = new Set<IncotermCode>(['CIF', 'CFR', 'CPT', 'CIP'])

/** Fallback rough USD cross-rates used only when user did not provide USD in benchmarkFxRates. */
const FALLBACK_TO_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CNY: 0.14,
  HKD: 0.128,
  JPY: 0.0065,
}

const FALLBACK_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CNY: 7.15,
  HKD: 7.8,
  JPY: 152,
}

const HEALTHY_DEST_LCL_USD_PER_CBM = 95
const HEALTHY_DEST_DO_FLAT_USD = 65
const SUSPICIOUS_LOW_FREIGHT_USD_PER_CBM = 10

function convertUsdMinorToSettlement(
  usdMinor: number,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  if (settlementCurrency === 'USD') return usdMinor
  const rate = benchmarkFxRates.USD ?? FALLBACK_FROM_USD[settlementCurrency]
  return convertMinorCurrency(usdMinor, 'USD', settlementCurrency, rate)
}

function estimateUsdPerUnit(
  amount: number,
  currency: CurrencyCode,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  if (currency === 'USD') return amount
  if (currency === settlementCurrency && benchmarkFxRates.USD && benchmarkFxRates.USD > 0) {
    return amount / benchmarkFxRates.USD
  }
  return amount * FALLBACK_TO_USD[currency]
}

/**
 * R9: LCL Zero/Negative Freight & Disguised Destination Rip-Off (Kickback) Detector.
 * - Seller side (CIF/CFR/CPT/CIP LCL): Warns before shipment when origin LCL freight is <= $10/CBM or negative,
 *   which almost always signals overseas consignee CISF/Handover kickback gouging.
 * - Buyer side (LCL): Aggregates ALL destination_local charges (CISF, CFS, DTHC, D/O, Handover/Unstuffing)
 *   into a unified per-CBM total and flags when disguised split charges exceed healthy regional ceilings ($95/CBM + $65 D/O).
 */
export const lclDestinationTrapRule: AuditRule = {
  id: 'R9_LCL_DEST_TRAP',
  category: 'lcl_trap',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    if (ctx.shipment.transportMode !== 'LCL') return []

    const findings: AuditFinding[] = []
    const {
      incoterm,
      userRole,
      volumeCbm,
      settlementCurrency,
      benchmarkFxRates,
    } = ctx.shipment

    // 9a. Seller pre-shipment warning: zero / negative / suspiciously low LCL ocean freight
    if (userRole === 'seller' && SELLER_MAIN_CARRIAGE_TERMS.has(incoterm)) {
      for (const line of ctx.lines) {
        const cid = line.normalized.canonicalId
        if (cid !== 'ocean_freight' && cid !== 'ocean_freight_all_in') continue

        const effVol =
          volumeCbm && volumeCbm > 0
            ? volumeCbm
            : line.item.unit === 'per_cbm' && line.item.quantity > 0
              ? line.item.quantity
              : 1

        const perCbmOrig =
          line.item.unit === 'per_cbm'
            ? line.item.unitPrice
            : line.item.billedAmount / Math.max(1, effVol)

        const usdPerCbm = estimateUsdPerUnit(
          perCbmOrig,
          line.item.currency,
          settlementCurrency,
          benchmarkFxRates,
        )

        if (usdPerCbm <= SUSPICIOUS_LOW_FREIGHT_USD_PER_CBM) {
          const isNegative = usdPerCbm < 0
          findings.push({
            id: `R9_LOW_FREIGHT_${line.item.id}`,
            ruleId: this.id,
            category: 'lcl_trap',
            severity: 'warning',
            lineItemId: line.item.id,
            titleZh: isNegative
              ? `LCL 负海运费（退佣）高危预警：目的港将向买方暴收高额杂费`
              : `LCL 零/超低海运费预警（$${usdPerCbm.toFixed(1)}/CBM）：警惕目的港高收倒挂`,
            titleEn: isNegative
              ? `LCL Negative Ocean Freight Trap ($${usdPerCbm.toFixed(1)}/CBM): Severe Destination Kickback Risk`
              : `Suspiciously Low LCL Ocean Freight ($${usdPerCbm.toFixed(1)}/CBM): Destination Rip-Off Warning`,
            detailZh: `在 ${incoterm} 拼箱条款下，「${line.item.rawName}」折合仅约 $${usdPerCbm.toFixed(2)}/CBM（低于正常海运成本阈值 $10/CBM）。实务中货代通常会通过向海外买方收取 $150–$300/CBM 的 CISF / 换单 / 分拨高收来弥补补贴，极易引发买方拒付、弃货或索赔。建议订舱前要求货代书面确认目的港费用上限清单。`,
            detailEn: `Under ${incoterm} LCL, "${line.item.rawName}" averages only ~$${usdPerCbm.toFixed(2)}/CBM (below the $10/CBM sanity floor). Subsidized origin LCL rates are routinely recouped via $150–$300/CBM destination CISF/Handover fees charged to your buyer, causing disputes or cargo abandonment. Request a written destination charges cap sheet before shipping.`,
            disputedAmountMinor: 0,
            isAdvisory: true,
            evidence: {
              usdPerCbm: Number(usdPerCbm.toFixed(2)),
              isNegative,
              incoterm,
            },
          })
        }
      }
    }

    // 9b. Buyer destination LCL aggregate per-CBM rip-off detector (catches split-name disguised CISF!)
    if (userRole === 'buyer') {
      const destLocalLines: PreparedBillLine[] = ctx.lines.filter(
        (l) => l.normalized.entry?.stage === 'destination_local' && l.billedSettlementMinor > 0,
      )
      if (destLocalLines.length === 0) return findings

      const inferredVol = destLocalLines.reduce(
        (maxV, l) => (l.item.unit === 'per_cbm' && l.item.quantity > maxV ? l.item.quantity : maxV),
        0,
      )
      const effectiveVol = volumeCbm && volumeCbm > 0 ? volumeCbm : inferredVol
      if (effectiveVol <= 0) return findings

      const totalDestMinor = destLocalLines.reduce((sum, l) => sum + l.billedSettlementMinor, 0)
      const healthyUsdPerCbm =
        ctx.ruleThresholds?.lclDestHealthyUsdPerCbm ?? HEALTHY_DEST_LCL_USD_PER_CBM
      const ceilingPerCbmMinor = convertUsdMinorToSettlement(
        healthyUsdPerCbm * 100,
        settlementCurrency,
        benchmarkFxRates,
      )
      const flatDoAllowanceMinor = convertUsdMinorToSettlement(
        HEALTHY_DEST_DO_FLAT_USD * 100,
        settlementCurrency,
        benchmarkFxRates,
      )
      const healthyCapTotalMinor =
        multiplyMinorByQuantity(ceilingPerCbmMinor, effectiveVol) + flatDoAllowanceMinor

      if (totalDestMinor > healthyCapTotalMinor && healthyCapTotalMinor > 0) {
        const excessMinor = totalDestMinor - healthyCapTotalMinor
        const excessPct = Math.round((excessMinor / healthyCapTotalMinor) * 100)
        const actualPerCbmMinor = Math.round(totalDestMinor / effectiveVol)
        const capPerCbmMinor = Math.round(healthyCapTotalMinor / effectiveVol)

        // Attach finding to the largest destination_local line, referencing all sibling destination fees
        const sortedDest = [...destLocalLines].sort(
          (a, b) => b.billedSettlementMinor - a.billedSettlementMinor,
        )
        const anchor = sortedDest[0]!
        const relatedIds = sortedDest.slice(1).map((l) => l.item.id)
        const lineNames = sortedDest.map((l) => l.item.rawName).join(' + ')

        findings.push({
          id: `R9_DEST_LCL_AGG_${anchor.item.id}`,
          ruleId: this.id,
          category: 'lcl_trap',
          severity: excessPct >= 40 ? 'error' : 'warning',
          lineItemId: anchor.item.id,
          relatedLineItemIds: relatedIds.length > 0 ? relatedIds : undefined,
          titleZh: `LCL 目的港拆分高收预警：合计 ${formatMoney(actualPerCbmMinor, settlementCurrency)}/CBM (+${excessPct}%)`,
          titleEn: `LCL Destination Fee Gouging: ${formatMoney(actualPerCbmMinor, settlementCurrency)}/CBM (+${excessPct}%)`,
          detailZh: `该票拼箱（${effectiveVol} CBM）共有 ${destLocalLines.length} 项目的港本地费用（${lineNames}），聚合总计 ${formatMoney(totalDestMinor, settlementCurrency)}（折合 ${formatMoney(actualPerCbmMinor, settlementCurrency)}/CBM），超出行业健康上限 ${formatMoney(healthyCapTotalMinor, settlementCurrency)}（约 ${formatMoney(capPerCbmMinor, settlementCurrency)}/CBM）达 ${excessPct}%（溢价 ${formatMoney(excessMinor, settlementCurrency)}）。高度疑似起运港低运费转嫁目的港高收/拆分 CISF，建议要求提供船东实付凭证并向发货人/货代主张核减。`,
          detailEn: `Aggregated ${destLocalLines.length} LCL destination local charges (${lineNames}) for ${effectiveVol} CBM total ${formatMoney(totalDestMinor, settlementCurrency)} (${formatMoney(actualPerCbmMinor, settlementCurrency)}/CBM), exceeding the healthy benchmark ceiling of ${formatMoney(healthyCapTotalMinor, settlementCurrency)} (~${formatMoney(capPerCbmMinor, settlementCurrency)}/CBM) by +${excessPct}% (${formatMoney(excessMinor, settlementCurrency)} excess). Strongly indicates origin-to-destination LCL kickback/disguised CISF.`,
          disputedAmountMinor: excessMinor,
          isAdvisory: true,
          evidence: {
            destChargeCount: destLocalLines.length,
            effectiveVolumeCbm: effectiveVol,
            totalDestMinor,
            healthyCapTotalMinor,
            excessPct,
          },
        })
      }
    }

    return findings
  },
}
