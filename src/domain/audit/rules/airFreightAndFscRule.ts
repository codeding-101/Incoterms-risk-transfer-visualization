import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { CurrencyCode, RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const IATA_WEIGHT_BREAKS = [45, 100, 300, 500, 1000] as const

const FALLBACK_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CNY: 7.15,
  HKD: 7.8,
  JPY: 152,
}

const HEALTHY_AIR_FSC_MAX_PCT = 25
const TRIGGER_AIR_FSC_PCT = 28
const HEALTHY_AIR_SSC_USD_PER_KG = 0.35

function usdMinorToSettlement(
  usdMinor: number,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  if (settlementCurrency === 'USD') return usdMinor
  const rate = benchmarkFxRates.USD ?? FALLBACK_FROM_USD[settlementCurrency]
  return convertMinorCurrency(usdMinor, 'USD', settlementCurrency, rate)
}

/**
 * R11: Air Freight & International Express Specialized Auditor.
 * - 11a: Diagnoses sneaky courier divisor substitution (1:200 / ÷5000 vs IATA air cargo 1:167 / ÷6000).
 * - 11b: Audits Air Fuel Surcharge (FSC) % ceiling and Security Screening Surcharge (SSC) $/kg ceiling.
 * - 11c: Alerts shippers when chargeable weight sits in the 12% cliff zone below IATA weight breaks
 *        (+45 / +100 / +300 / +500 / +1000 kg) to request Next Weight-Break As-Is Rating.
 */
export const airFreightAndFscRule: AuditRule = {
  id: 'R11_AIR_FSC_WEIGHT_BREAK',
  category: 'air_surcharge',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    if (ctx.shipment.transportMode !== 'AIR') return []

    const findings: AuditFinding[] = []
    const {
      volumeCbm,
      actualGrossWeightKg,
      volumetricRatioKgPerCbm,
      settlementCurrency,
      benchmarkFxRates,
    } = ctx.shipment

    const airFreightLines = ctx.lines.filter(
      (l) => l.normalized.canonicalId === 'air_freight' && l.billedSettlementMinor > 0,
    )
    const totalAirFreightSettlementMinor = airFreightLines.reduce(
      (sum, l) => sum + l.billedSettlementMinor,
      0,
    )

    // 11a. Express ÷5000 (1:200) vs IATA ÷6000 (1:167) volumetric divisor substitution diagnosis
    const configuredRatio = volumetricRatioKgPerCbm ?? 167
    if (volumeCbm && volumeCbm > 0 && configuredRatio <= 170) {
      const grossKg = actualGrossWeightKg ?? 0
      const iataCw = Math.ceil(Math.max(grossKg, volumeCbm * configuredRatio) * 2) / 2
      const expressCw = Math.ceil(Math.max(grossKg, volumeCbm * 200) * 2) / 2

      if (expressCw > iataCw * 1.05) {
        for (const line of airFreightLines) {
          if (line.item.unit !== 'per_kg') continue
          const tol = Math.max(1.5, expressCw * 0.03)
          if (Math.abs(line.item.quantity - expressCw) <= tol) {
            const extraKg = Number((line.item.quantity - iataCw).toFixed(1))
            findings.push({
              id: `R11_DIVISOR_${line.item.id}`,
              ruleId: this.id,
              category: 'air_surcharge',
              severity: 'warning',
              lineItemId: line.item.id,
              titleZh: `疑似偷用快递 1:200 (÷5000) 替代空运 IATA 1:167 (÷6000) 计泡`,
              titleEn: `Express ÷5000 Divisor Substituted for IATA ÷6000 Air Cargo Formula`,
              detailZh: `实测体积 ${volumeCbm} CBM 按国际空运标准 IATA 1:167（÷6000）应计 ${iataCw} KG，但「${line.item.rawName}」按 ${line.item.quantity} KG 计费，精确吻合国际快递 1:200（÷5000 = ${expressCw} KG）系数（虚增 ${extraKg} KG）。除非订舱前明确约定快递渠道，否则应要求按 IATA 1:167 重算（金额核减已由 R7 计入）。`,
              detailEn: `At ${volumeCbm} CBM, standard IATA Air Cargo (1:167 / ÷6000) yields ${iataCw} KG, whereas "${line.item.rawName}" bills ${line.item.quantity} KG—matching the courier 1:200 (÷5000 = ${expressCw} KG) divisor (+${extraKg} KG). Request IATA 1:167 re-rating (hard deduction counted under R7).`,
              disputedAmountMinor: 0,
              isAdvisory: true,
              evidence: {
                iataChargeableKg: iataCw,
                expressDivisorKg: expressCw,
                billedKg: line.item.quantity,
              },
            })
          }
        }
      }
    }

    // 11b. Air Fuel Surcharge (FSC) & Security Surcharge (SSC) ceiling check
    const airFscMaxPct = ctx.ruleThresholds?.airFscMaxPct ?? HEALTHY_AIR_FSC_MAX_PCT
    const airFscTriggerPct = airFscMaxPct + (TRIGGER_AIR_FSC_PCT - HEALTHY_AIR_FSC_MAX_PCT)
    for (const line of ctx.lines) {
      const cid = line.normalized.canonicalId
      if (line.billedSettlementMinor <= 0) continue

      if (cid === 'air_fsc') {
        if (line.item.unit === 'percentage' && line.item.unitPrice > airFscMaxPct) {
          const excessMinor = Math.round(
            (line.billedSettlementMinor * (line.item.unitPrice - airFscMaxPct)) /
              line.item.unitPrice,
          )
          findings.push({
            id: `R11_FSC_PCT_${line.item.id}`,
            ruleId: this.id,
            category: 'air_surcharge',
            severity: 'warning',
            lineItemId: line.item.id,
            titleZh: `空运/快递燃油附加费率偏高 (${line.item.unitPrice}% > ${airFscMaxPct}%)`,
            titleEn: `Elevated Air / Express Fuel Surcharge (${line.item.unitPrice}% vs ${airFscMaxPct}% cap)`,
            detailZh: `「${line.item.rawName}」按 ${line.item.unitPrice}% 收取燃油附加费（${formatMoney(line.billedSettlementMinor, settlementCurrency)}），高于常规航司/快递参考上限 ${airFscMaxPct}%，建议核对当月航司官网公布燃油指数并争取核减约 ${formatMoney(excessMinor, settlementCurrency)}。`,
            detailEn: `"${line.item.rawName}" applies ${line.item.unitPrice}% FSC (${formatMoney(line.billedSettlementMinor, settlementCurrency)}), above the ${airFscMaxPct}% market reference ceiling (~${formatMoney(excessMinor, settlementCurrency)} excess). Verify official monthly carrier FSC index.`,
            disputedAmountMinor: Math.max(0, excessMinor),
            isAdvisory: true,
            evidence: {
              billedFscPct: line.item.unitPrice,
              referenceCapPct: airFscMaxPct,
            },
          })
        } else if (totalAirFreightSettlementMinor > 0) {
          const impliedPct = Number(
            ((line.billedSettlementMinor / totalAirFreightSettlementMinor) * 100).toFixed(1),
          )
          if (impliedPct > airFscTriggerPct) {
            const capMinor = Math.round((totalAirFreightSettlementMinor * airFscMaxPct) / 100)
            const excessMinor = Math.max(0, line.billedSettlementMinor - capMinor)
            findings.push({
              id: `R11_FSC_IMPLIED_${line.item.id}`,
              ruleId: this.id,
              category: 'air_surcharge',
              severity: 'warning',
              lineItemId: line.item.id,
              titleZh: `空运燃油附加费折合主运费 ${impliedPct}%，疑似虚高或扩大计费基数`,
              titleEn: `Air FSC Equals ${impliedPct}% of Base Air Freight (Above ${airFscMaxPct}% Reference)`,
              detailZh: `「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 占基础空运费 (${formatMoney(totalAirFreightSettlementMinor, settlementCurrency)}) 高达 ${impliedPct}%，显著超出常规 ${airFscMaxPct}% 区间（溢出约 ${formatMoney(excessMinor, settlementCurrency)}）。请核查是否错误地将操作费/报关费纳入了燃油计费基数。`,
              detailEn: `"${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) equals ${impliedPct}% of base air freight (${formatMoney(totalAirFreightSettlementMinor, settlementCurrency)}), exceeding the ${airFscMaxPct}% reference ceiling by ~${formatMoney(excessMinor, settlementCurrency)}. Check whether non-freight charges were inflated into the FSC base.`,
              disputedAmountMinor: excessMinor,
              isAdvisory: true,
              evidence: {
                impliedFscPct: impliedPct,
                referenceCapPct: airFscMaxPct,
              },
            })
          }
        }
      }

      if (cid === 'air_ssc' && line.item.unit === 'per_kg' && line.item.quantity > 0) {
        const capPerKgMinor = usdMinorToSettlement(
          Math.round(HEALTHY_AIR_SSC_USD_PER_KG * 100),
          settlementCurrency,
          benchmarkFxRates,
        )
        const capTotalMinor = multiplyMinorByQuantity(capPerKgMinor, line.item.quantity)
        if (line.billedSettlementMinor > capTotalMinor && capTotalMinor > 0) {
          const excessMinor = line.billedSettlementMinor - capTotalMinor
          findings.push({
            id: `R11_SSC_${line.item.id}`,
            ruleId: this.id,
            category: 'air_surcharge',
            severity: 'advisory',
            lineItemId: line.item.id,
            titleZh: `空运安检/战争险附加费 (SSC) 高于行业常见上限`,
            titleEn: `Air Security Surcharge (SSC) Above Market Ceiling`,
            detailZh: `「${line.item.rawName}」实收 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}，按 ${line.item.quantity} KG 核算高于常规参考上限（约 $0.35/KG，合计 ${formatMoney(capTotalMinor, settlementCurrency)}），可供核价参考（溢出 ${formatMoney(excessMinor, settlementCurrency)}）。`,
            detailEn: `"${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) for ${line.item.quantity} KG exceeds typical ~$0.35/KG market ceiling (${formatMoney(capTotalMinor, settlementCurrency)}, +${formatMoney(excessMinor, settlementCurrency)}).`,
            disputedAmountMinor: excessMinor,
            isAdvisory: true,
            evidence: {
              capTotalMinor,
              billedMinor: line.billedSettlementMinor,
            },
          })
        }
      }
    }

    // 11c. IATA Weight-Break Cliff Optimization Alert (+45 / +100 / +300 / +500 / +1000 kg)
    for (const line of airFreightLines) {
      if (line.item.unit !== 'per_kg' || line.item.quantity <= 0) continue
      const qty = line.item.quantity
      const nextBreak = IATA_WEIGHT_BREAKS.find((b) => qty < b && qty >= b * 0.88)
      if (!nextBreak) continue

      const breakEvenRate = Number(((line.item.unitPrice * qty) / nextBreak).toFixed(2))
      findings.push({
        id: `R11_BREAK_${line.item.id}`,
        ruleId: this.id,
        category: 'air_surcharge',
        severity: 'advisory',
        lineItemId: line.item.id,
        titleZh: `接近空运 +${nextBreak}kg 重量段分界线（当前 ${qty} KG）：建议核算「靠级计费」`,
        titleEn: `Near IATA +${nextBreak}kg Weight Break (${qty} KG): Verify Lower-of-Next-Break Rating`,
        detailZh: `「${line.item.rawName}」当前按 ${qty} KG × ${line.item.currency} ${line.item.unitPrice}/KG 计费，距下一重量阶梯 +${nextBreak} KG 仅差 ${Number((nextBreak - qty).toFixed(1))} KG。按 IATA 靠级计费惯例，只要 +${nextBreak} KG 档单价低于 ${line.item.currency} ${breakEvenRate}/KG，直接按 ${nextBreak} KG 靠级计费反而更省钱，建议向货代确认下一档运价。`,
        detailEn: `"${line.item.rawName}" bills ${qty} KG at ${line.item.currency} ${line.item.unitPrice}/KG—only ${Number((nextBreak - qty).toFixed(1))} KG below the +${nextBreak} KG IATA tier. Under standard Lower-of-Next-Break rules, if the +${nextBreak} KG rate is below ${line.item.currency} ${breakEvenRate}/KG, rating as ${nextBreak} KG reduces total freight.`,
        disputedAmountMinor: 0,
        isAdvisory: true,
        evidence: {
          billedKg: qty,
          nextWeightBreakKg: nextBreak,
          breakEvenUnitPrice: breakEvenRate,
        },
      })
    }

    return findings
  },
}
