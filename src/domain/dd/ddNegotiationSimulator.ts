import type { CurrencyCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { addDays } from '@/domain/primitives/isoDate'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import { calculateDD, type DDCalculationInput } from './ddCalculator'

export type FreeTimeExtensionTarget = 'demurrage' | 'detention' | 'both'

export interface FreeTimeExtensionPoint {
  extraFreeDays: number
  ddCostMinor: number
  savingsVsBaseMinor: number
  valuePerExtraFreeDayPerCntrMinor: number
  netBenefitAfterPremiumMinor: number
}

export interface DwellSensitivityRow {
  totalDwellDays: number
  demurrageDaysSpan: number
  detentionDaysSpan: number
  baseCostMinor: number
  extensions: FreeTimeExtensionPoint[]
}

export interface ExtensionSummaryMetric {
  extraFreeDays: number
  /** Earliest simulated dwell day where D&D savings >= ocean freight premium (null if never breaks even). */
  breakEvenDwellDays: number | null
  maxSavingsMinor: number
  peakValuePerFreeDayPerCntrMinor: number
}

export interface DDNegotiationSimulation {
  currency: CurrencyCode
  containerCount: number
  mode: DDCalculationInput['mode']
  extensionTarget: FreeTimeExtensionTarget
  demurrageSplitPct: number
  oceanFreightPremiumPerCntrMinor: number
  oceanPremiumTotalMinor: number
  extraFreeDaysList: number[]
  rows: DwellSensitivityRow[]
  extensionSummaries: ExtensionSummaryMetric[]
  evidenceStamp: AuditEvidenceStamp
}

export interface CarrierOfferComparisonRow {
  totalDwellDays: number
  offerADdMinor: number
  offerBDdMinor: number
  /** Positive means Offer B saves money vs Offer A on total (Ocean Spread + D&D) landed basis. */
  netAdvantageBMinor: number
  winner: 'A' | 'B' | 'tie'
}

export interface CarrierOfferComparisonResult {
  currency: CurrencyCode
  containerCount: number
  freightSpreadBMinusAPerCntrMinor: number
  freightSpreadTotalMinor: number
  rows: CarrierOfferComparisonRow[]
  /** Earliest dwell day where Offer B beats Offer A (or null if Offer A wins all simulated dwells). */
  crossOverDwellDay: number | null
}

const DEFAULT_DWELL_DAYS = [5, 7, 9, 11, 13, 15, 18]
const DEFAULT_EXTRA_FREE_DAYS = [0, 3, 5, 7]

function applyExtraFreeDays(
  baseInput: DDCalculationInput,
  extraFreeDays: number,
  target: FreeTimeExtensionTarget,
): DDCalculationInput {
  if (extraFreeDays <= 0) return baseInput
  if (baseInput.mode === 'combined' && baseInput.combinedSchedule) {
    return {
      ...baseInput,
      combinedSchedule: {
        ...baseInput.combinedSchedule,
        freeDays: baseInput.combinedSchedule.freeDays + extraFreeDays,
      },
    }
  }
  const addDem = target === 'demurrage' || target === 'both' ? extraFreeDays : 0
  const addDet = target === 'detention' || target === 'both' ? extraFreeDays : 0
  return {
    ...baseInput,
    demurrageSchedule: baseInput.demurrageSchedule
      ? {
          ...baseInput.demurrageSchedule,
          freeDays: baseInput.demurrageSchedule.freeDays + addDem,
        }
      : undefined,
    detentionSchedule: baseInput.detentionSchedule
      ? {
          ...baseInput.detentionSchedule,
          freeDays: baseInput.detentionSchedule.freeDays + addDet,
        }
      : undefined,
  }
}

function buildDwellDates(
  dischargeDate: string,
  totalDwellDays: number,
  demurrageSplitPct: number,
): { gateOutFullDate: string; emptyReturnDate: string; demurrageSpan: number; detentionSpan: number } {
  const safeTotal = Math.max(1, Math.round(totalDwellDays))
  const pct = Math.min(85, Math.max(20, demurrageSplitPct))
  const demurrageSpan = Math.max(1, Math.round((safeTotal * pct) / 100))
  const detentionSpan = Math.max(0, safeTotal - demurrageSpan)
  const gateOutFullDate = addDays(dischargeDate, demurrageSpan)
  const emptyReturnDate = addDays(gateOutFullDate, detentionSpan)
  return { gateOutFullDate, emptyReturnDate, demurrageSpan, detentionSpan }
}

/**
 * Pure deterministic D&D Free-Time Negotiation Sensitivity Simulator.
 * Sweeps container dwell durations against negotiated extra free days using the real UTC
 * holiday-aware calculateDD() engine to quantify exact dollar value per extra free day & break-even dwells.
 */
export function simulateFreeTimeNegotiation(params: {
  baseInput: DDCalculationInput
  dwellDaysList?: number[]
  extraFreeDaysList?: number[]
  demurrageSplitPct?: number
  extensionTarget?: FreeTimeExtensionTarget
  oceanFreightPremiumPerCntrMajor?: number
}): DDNegotiationSimulation {
  const { baseInput } = params
  const currency = baseInput.currency
  const containerCount = Math.max(1, baseInput.containerCount)
  const demurrageSplitPct = Math.min(85, Math.max(20, params.demurrageSplitPct ?? 55))
  const extensionTarget: FreeTimeExtensionTarget =
    baseInput.mode === 'combined' ? 'both' : (params.extensionTarget ?? 'demurrage')

  const dwellDaysList = (params.dwellDaysList ?? DEFAULT_DWELL_DAYS)
    .filter((d) => Number.isFinite(d) && d >= 1)
    .sort((a, b) => a - b)

  const extraFreeDaysList = Array.from(
    new Set([0, ...(params.extraFreeDaysList ?? DEFAULT_EXTRA_FREE_DAYS).filter((d) => d >= 0)]),
  ).sort((a, b) => a - b)

  const oceanFreightPremiumPerCntrMinor = Math.max(
    0,
    toMinor(params.oceanFreightPremiumPerCntrMajor ?? 0, currency),
  )
  const oceanPremiumTotalMinor = oceanFreightPremiumPerCntrMinor * containerCount

  const cleanBase: DDCalculationInput = {
    ...baseInput,
    availableDate: undefined,
    disputedDays: [],
    billedAmount: undefined,
  }

  const rows: DwellSensitivityRow[] = dwellDaysList.map((totalDwellDays) => {
    const { gateOutFullDate, emptyReturnDate, demurrageSpan, detentionSpan } = buildDwellDates(
      cleanBase.dischargeDate,
      totalDwellDays,
      demurrageSplitPct,
    )

    const baseCalc = calculateDD({
      ...cleanBase,
      gateOutFullDate,
      emptyReturnDate,
    })
    const baseCostMinor = baseCalc.strictTotalMinor

    const extensions: FreeTimeExtensionPoint[] = extraFreeDaysList.map((extraFreeDays) => {
      if (extraFreeDays === 0) {
        return {
          extraFreeDays: 0,
          ddCostMinor: baseCostMinor,
          savingsVsBaseMinor: 0,
          valuePerExtraFreeDayPerCntrMinor: 0,
          netBenefitAfterPremiumMinor: 0,
        }
      }
      const extendedInput = applyExtraFreeDays(
        { ...cleanBase, gateOutFullDate, emptyReturnDate },
        extraFreeDays,
        extensionTarget,
      )
      const extCalc = calculateDD(extendedInput)
      const ddCostMinor = extCalc.strictTotalMinor
      const savingsVsBaseMinor = Math.max(0, baseCostMinor - ddCostMinor)
      const valuePerExtraFreeDayPerCntrMinor = Math.round(
        savingsVsBaseMinor / (extraFreeDays * containerCount),
      )
      const netBenefitAfterPremiumMinor = savingsVsBaseMinor - oceanPremiumTotalMinor

      return {
        extraFreeDays,
        ddCostMinor,
        savingsVsBaseMinor,
        valuePerExtraFreeDayPerCntrMinor,
        netBenefitAfterPremiumMinor,
      }
    })

    return {
      totalDwellDays,
      demurrageDaysSpan: demurrageSpan,
      detentionDaysSpan: detentionSpan,
      baseCostMinor,
      extensions,
    }
  })

  const extensionSummaries: ExtensionSummaryMetric[] = extraFreeDaysList
    .filter((d) => d > 0)
    .map((extraFreeDays) => {
      let breakEvenDwellDays: number | null = null
      let maxSavingsMinor = 0
      let peakValuePerFreeDayPerCntrMinor = 0

      for (const row of rows) {
        const pt = row.extensions.find((e) => e.extraFreeDays === extraFreeDays)!
        if (pt.savingsVsBaseMinor > maxSavingsMinor) {
          maxSavingsMinor = pt.savingsVsBaseMinor
        }
        if (pt.valuePerExtraFreeDayPerCntrMinor > peakValuePerFreeDayPerCntrMinor) {
          peakValuePerFreeDayPerCntrMinor = pt.valuePerExtraFreeDayPerCntrMinor
        }
        if (breakEvenDwellDays === null) {
          const qualifies =
            oceanPremiumTotalMinor > 0
              ? pt.savingsVsBaseMinor >= oceanPremiumTotalMinor
              : pt.savingsVsBaseMinor > 0
          if (qualifies) breakEvenDwellDays = row.totalDwellDays
        }
      }

      return {
        extraFreeDays,
        breakEvenDwellDays,
        maxSavingsMinor,
        peakValuePerFreeDayPerCntrMinor,
      }
    })

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'dd_free_time_negotiation',
    currency,
    containerCount,
    mode: baseInput.mode,
    extensionTarget,
    demurrageSplitPct,
    oceanPremiumTotalMinor,
    summaryMatrix: extensionSummaries.map((s) => `${s.extraFreeDays}:${s.maxSavingsMinor}`),
  })

  return {
    currency,
    containerCount,
    mode: baseInput.mode,
    extensionTarget,
    demurrageSplitPct,
    oceanFreightPremiumPerCntrMinor,
    oceanPremiumTotalMinor,
    extraFreeDaysList,
    rows,
    extensionSummaries,
    evidenceStamp,
  }
}

/**
 * Compares two competing carrier D&D tariff structures (Offer A vs Offer B, with optional ocean freight
 * price spread) across dwell durations to pinpoint the exact cross-over dwell day.
 */
export function compareTwoCarrierOffers(params: {
  offerAInput: DDCalculationInput
  offerBInput: DDCalculationInput
  /** Offer B ocean freight minus Offer A ocean freight per container (in offerAInput.currency). */
  freightSpreadBMinusAPerCntrMajor?: number
  dwellDaysList?: number[]
  demurrageSplitPct?: number
}): CarrierOfferComparisonResult {
  const { offerAInput, offerBInput } = params
  const currency = offerAInput.currency
  const containerCount = Math.max(1, offerAInput.containerCount)
  const demurrageSplitPct = Math.min(85, Math.max(20, params.demurrageSplitPct ?? 55))
  const dwellDaysList = (params.dwellDaysList ?? DEFAULT_DWELL_DAYS)
    .filter((d) => Number.isFinite(d) && d >= 1)
    .sort((a, b) => a - b)

  const freightSpreadBMinusAPerCntrMinor = toMinor(
    params.freightSpreadBMinusAPerCntrMajor ?? 0,
    currency,
  )
  const freightSpreadTotalMinor = freightSpreadBMinusAPerCntrMinor * containerCount

  let crossOverDwellDay: number | null = null
  const rows: CarrierOfferComparisonRow[] = dwellDaysList.map((totalDwellDays) => {
    const { gateOutFullDate, emptyReturnDate } = buildDwellDates(
      offerAInput.dischargeDate,
      totalDwellDays,
      demurrageSplitPct,
    )
    const calcA = calculateDD({
      ...offerAInput,
      containerCount,
      availableDate: undefined,
      disputedDays: [],
      billedAmount: undefined,
      gateOutFullDate,
      emptyReturnDate,
    })
    const calcB = calculateDD({
      ...offerBInput,
      dischargeDate: offerAInput.dischargeDate,
      containerCount,
      availableDate: undefined,
      disputedDays: [],
      billedAmount: undefined,
      gateOutFullDate,
      emptyReturnDate,
    })

    const offerADdMinor = calcA.strictTotalMinor
    const offerBDdMinor = calcB.strictTotalMinor
    const netAdvantageBMinor = offerADdMinor - (offerBDdMinor + freightSpreadTotalMinor)
    const winner: 'A' | 'B' | 'tie' =
      netAdvantageBMinor > 0 ? 'B' : netAdvantageBMinor < 0 ? 'A' : 'tie'

    if (crossOverDwellDay === null && winner === 'B') {
      crossOverDwellDay = totalDwellDays
    }

    return {
      totalDwellDays,
      offerADdMinor,
      offerBDdMinor,
      netAdvantageBMinor,
      winner,
    }
  })

  return {
    currency,
    containerCount,
    freightSpreadBMinusAPerCntrMinor,
    freightSpreadTotalMinor,
    rows,
    crossOverDwellDay,
  }
}

/**
 * Generates a concise bilingual RFP Free-Time Negotiation Brief ready to send to carriers or procurement leads.
 */
export function buildNegotiationBriefText(
  sim: DDNegotiationSimulation,
  templateLabel: string,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const ccy = sim.currency
  const lines: string[] = []

  lines.push(
    isZh
      ? `【船东免箱期 RFP 谈判与滞期敏感性测算摘要】`
      : `[CARRIER FREE-TIME RFP NEGOTIATION & DWELL SENSITIVITY BRIEF]`,
  )
  lines.push(
    isZh
      ? `参考费率模板：${templateLabel} ｜ 柜量：${sim.containerCount} 柜 ｜ 滞港/滞箱时长占比：${sim.demurrageSplitPct}% / ${100 - sim.demurrageSplitPct}%`
      : `Tariff Baseline: ${templateLabel} | Containers: ${sim.containerCount} | Port/Detention Split: ${sim.demurrageSplitPct}% / ${100 - sim.demurrageSplitPct}%`,
  )
  if (sim.oceanFreightPremiumPerCntrMinor > 0) {
    lines.push(
      isZh
        ? `对比海运费溢价：+${formatMoney(sim.oceanFreightPremiumPerCntrMinor, ccy)}/柜（合计 ${formatMoney(sim.oceanPremiumTotalMinor, ccy)}）`
        : `Ocean Freight Premium Modeled: +${formatMoney(sim.oceanFreightPremiumPerCntrMinor, ccy)}/cntr (Total ${formatMoney(sim.oceanPremiumTotalMinor, ccy)})`,
    )
  }
  lines.push('')

  for (const s of sim.extensionSummaries) {
    lines.push(
      isZh
        ? `- 争取 +${s.extraFreeDays} 天免箱期：单天单柜峰值价值 ${formatMoney(s.peakValuePerFreeDayPerCntrMinor, ccy)}，高拥堵场景最高可省 ${formatMoney(s.maxSavingsMinor, ccy)}${s.breakEvenDwellDays !== null ? `（第 ${s.breakEvenDwellDays} 天起净盈利）` : ''}`
        : `- +${s.extraFreeDays} Extra Free Days: Peak value ${formatMoney(s.peakValuePerFreeDayPerCntrMinor, ccy)}/day/cntr, max savings ${formatMoney(s.maxSavingsMinor, ccy)}${s.breakEvenDwellDays !== null ? ` (break-even at ${s.breakEvenDwellDays}d dwell)` : ''}`,
    )
  }

  lines.push('')
  lines.push(`Local SHA-256 Digest: ${sim.evidenceStamp.shortCode} (FreightLint Local-First)`)
  return lines.join('\n')
}
