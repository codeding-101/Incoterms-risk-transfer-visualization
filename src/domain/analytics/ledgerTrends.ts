import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack, type TransportMode } from '@/rules'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { applyFindingDecisions, type FindingDecisionMap } from '@/domain/audit/resolution'
import { RULE_CATALOG } from '@/domain/audit/ruleConfig'
import type {
  BillLineItem,
  DestinationRegion,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'

export interface TrendLedgerRecordInput {
  id: string
  savedAt: string
  shipmentRef: string
  forwarderName: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  auditedPayableMinor: number
  actualRecoveredMinor?: number
  disputeStatus?: 'pending' | 'disputing' | 'recovered' | 'settled'
  findingDecisions?: FindingDecisionMap
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
}

export interface RuleSavingsAttribution {
  ruleId: string
  ruleCode: string
  nameZh: string
  nameEn: string
  currency: CurrencyCode
  hitCount: number
  totalDisputedMinor: number
  sharePct: number
}

export interface LaneUnitCostBenchmark {
  laneKey: string
  originPortCode: string
  destinationRegion: DestinationRegion | 'ANY'
  transportMode: TransportMode
  equipmentLabel: string
  unitLabel: string
  currency: CurrencyCode
  shipmentCount: number
  minUnitCostMinor: number
  medianUnitCostMinor: number
  maxUnitCostMinor: number
  latestUnitCostMinor: number
  outlierCount: number
}

export interface MonthlySpendPoint {
  month: string
  currency: CurrencyCode
  shipmentCount: number
  invoicedMinor: number
  disputedMinor: number
  auditedPayableMinor: number
  realizedRecoveredMinor: number
  savingsRatePct: number
}

export interface LedgerVisualAnalytics {
  primaryCurrency: CurrencyCode
  totalShipments: number
  ruleSavingsPareto: RuleSavingsAttribution[]
  laneBenchmarks: LaneUnitCostBenchmark[]
  monthlySeries: MonthlySpendPoint[]
  evidenceStamp: AuditEvidenceStamp
}

const RULE_META_BY_ID = new Map(RULE_CATALOG.map((r) => [r.ruleId, r]))

function medianInt(sorted: number[]): number {
  const n = sorted.length
  if (n === 0) return 0
  const mid = Math.floor(n / 2)
  return n % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
}

function resolveRealizedMinor(rec: TrendLedgerRecordInput): number {
  if (typeof rec.actualRecoveredMinor === 'number' && Number.isFinite(rec.actualRecoveredMinor)) {
    return Math.max(0, Math.round(rec.actualRecoveredMinor))
  }
  return rec.disputeStatus === 'recovered' ? Math.max(0, rec.totalHardDisputedMinor) : 0
}

function computeUnitBasis(shipment: ShipmentContext): {
  denom: number
  unitLabel: string
  equipmentLabel: string
} {
  if (shipment.transportMode === 'LCL') {
    return {
      denom: Math.max(1, shipment.volumeCbm ?? 1),
      unitLabel: '/CBM',
      equipmentLabel: 'LCL',
    }
  }
  if (shipment.transportMode === 'AIR' || shipment.transportMode === 'EXPRESS') {
    const ratio = shipment.volumetricRatioKgPerCbm ?? (shipment.transportMode === 'EXPRESS' ? 200 : 167)
    const volKg = (shipment.volumeCbm ?? 0) * ratio
    const cw = Math.max(1, shipment.actualGrossWeightKg ?? 0, volKg)
    return {
      denom: cw,
      unitLabel: '/KG',
      equipmentLabel: shipment.transportMode,
    }
  }
  const size = shipment.containerSize ?? '40HQ'
  return {
    denom: Math.max(1, shipment.containerCount || 1),
    unitLabel: `/${size}`,
    equipmentLabel: size,
  }
}

/**
 * Pure deterministic CFO & Procurement visual analytics engine over archived local ledger records.
 * Computes R1–R20 rule savings attribution (Pareto), per-lane/mode unit cost benchmarks,
 * and monthly spend vs. recovery timelines with zero DOM dependencies.
 */
export function computeLedgerVisualAnalytics(
  records: TrendLedgerRecordInput[],
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): LedgerVisualAnalytics {
  if (records.length === 0) {
    return {
      primaryCurrency: 'CNY',
      totalShipments: 0,
      ruleSavingsPareto: [],
      laneBenchmarks: [],
      monthlySeries: [],
      evidenceStamp: computeAuditEvidenceStamp({ kind: 'ledger_visual_analytics', count: 0 }),
    }
  }

  // Determine dominant currency across archived ledger
  const ccyCounts = new Map<CurrencyCode, number>()
  for (const r of records) {
    ccyCounts.set(r.settlementCurrency, (ccyCounts.get(r.settlementCurrency) ?? 0) + 1)
  }
  let primaryCurrency: CurrencyCode = records[0]!.settlementCurrency
  let maxCount = 0
  for (const [ccy, cnt] of ccyCounts.entries()) {
    if (cnt > maxCount) {
      maxCount = cnt
      primaryCurrency = ccy
    }
  }

  // 1. R1–R20 Rule Savings Attribution Pareto (primary currency)
  const ruleBuckets = new Map<string, { hitCount: number; disputedMinor: number }>()
  for (const rec of records) {
    if (rec.settlementCurrency !== primaryCurrency) continue
    const rawReport = runFreightAudit(
      {
        shipment: rec.shipment,
        billItems: rec.billItems,
        quoteItems: rec.quoteItems,
      },
      { rulesPack },
    )
    const effective = rec.findingDecisions
      ? applyFindingDecisions(rawReport, rec.findingDecisions).effectiveReport
      : rawReport

    for (const f of effective.findings) {
      if (f.isAdvisory || f.disputedAmountMinor <= 0) continue
      const cur = ruleBuckets.get(f.ruleId) ?? { hitCount: 0, disputedMinor: 0 }
      cur.hitCount += 1
      cur.disputedMinor += f.disputedAmountMinor
      ruleBuckets.set(f.ruleId, cur)
    }
  }

  const totalAttributedMinor = Array.from(ruleBuckets.values()).reduce(
    (s, b) => s + b.disputedMinor,
    0,
  )
  const ruleSavingsPareto: RuleSavingsAttribution[] = Array.from(ruleBuckets.entries())
    .map(([ruleId, bucket]) => {
      const meta = RULE_META_BY_ID.get(ruleId)
      return {
        ruleId,
        ruleCode: meta?.code ?? ruleId.slice(0, 3),
        nameZh: meta?.shortZh ?? ruleId,
        nameEn: meta?.shortEn ?? ruleId,
        currency: primaryCurrency,
        hitCount: bucket.hitCount,
        totalDisputedMinor: bucket.disputedMinor,
        sharePct:
          totalAttributedMinor > 0
            ? Number(((bucket.disputedMinor / totalAttributedMinor) * 100).toFixed(1))
            : 0,
      }
    })
    .sort((a, b) => b.totalDisputedMinor - a.totalDisputedMinor)

  // 2. Per-Lane & Transport-Mode Normalized Unit Cost Benchmarks
  const laneMap = new Map<
    string,
    {
      originPortCode: string
      destinationRegion: DestinationRegion | 'ANY'
      transportMode: TransportMode
      equipmentLabel: string
      unitLabel: string
      currency: CurrencyCode
      samples: Array<{ savedAt: string; unitCostMinor: number }>
    }
  >()

  for (const rec of records) {
    if (rec.auditedPayableMinor <= 0) continue
    const origin = (rec.shipment.originPortCode ?? 'ANY').toUpperCase()
    const dest: DestinationRegion | 'ANY' = rec.shipment.destinationRegion ?? 'ANY'
    const mode = rec.shipment.transportMode
    const { denom, unitLabel, equipmentLabel } = computeUnitBasis(rec.shipment)
    const unitCostMinor = Math.round(rec.auditedPayableMinor / denom)
    const key = `${origin}|${dest}|${mode}|${equipmentLabel}|${rec.settlementCurrency}`

    const group = laneMap.get(key) ?? {
      originPortCode: origin,
      destinationRegion: dest,
      transportMode: mode,
      equipmentLabel,
      unitLabel,
      currency: rec.settlementCurrency,
      samples: [],
    }
    group.samples.push({ savedAt: rec.savedAt, unitCostMinor })
    laneMap.set(key, group)
  }

  const laneBenchmarks: LaneUnitCostBenchmark[] = Array.from(laneMap.entries())
    .map(([laneKey, g]) => {
      const sortedVals = g.samples.map((s) => s.unitCostMinor).sort((a, b) => a - b)
      const byDate = [...g.samples].sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      const medianVal = medianInt(sortedVals)
      const outlierThreshold = Math.round(medianVal * 1.2)
      const outlierCount = sortedVals.filter((v) => v > outlierThreshold && medianVal > 0).length
      return {
        laneKey,
        originPortCode: g.originPortCode,
        destinationRegion: g.destinationRegion,
        transportMode: g.transportMode,
        equipmentLabel: g.equipmentLabel,
        unitLabel: g.unitLabel,
        currency: g.currency,
        shipmentCount: g.samples.length,
        minUnitCostMinor: sortedVals[0] ?? 0,
        medianUnitCostMinor: medianVal,
        maxUnitCostMinor: sortedVals[sortedVals.length - 1] ?? 0,
        latestUnitCostMinor: byDate[0]?.unitCostMinor ?? 0,
        outlierCount,
      }
    })
    .sort((a, b) => b.shipmentCount - a.shipmentCount || b.medianUnitCostMinor - a.medianUnitCostMinor)

  // 3. Monthly Spend vs. Savings vs. Realized Recovery Series
  const monthMap = new Map<string, MonthlySpendPoint>()
  for (const rec of records) {
    const month = (rec.shipment.shipmentDate || rec.savedAt || '').slice(0, 7) || 'Unknown'
    const key = `${month}|${rec.settlementCurrency}`
    const pt = monthMap.get(key) ?? {
      month,
      currency: rec.settlementCurrency,
      shipmentCount: 0,
      invoicedMinor: 0,
      disputedMinor: 0,
      auditedPayableMinor: 0,
      realizedRecoveredMinor: 0,
      savingsRatePct: 0,
    }
    pt.shipmentCount += 1
    pt.invoicedMinor += rec.totalBilledMinor
    pt.disputedMinor += rec.totalHardDisputedMinor
    pt.auditedPayableMinor += rec.auditedPayableMinor
    pt.realizedRecoveredMinor += resolveRealizedMinor(rec)
    pt.savingsRatePct =
      pt.invoicedMinor > 0
        ? Number(((pt.disputedMinor / pt.invoicedMinor) * 100).toFixed(1))
        : 0
    monthMap.set(key, pt)
  }

  const monthlySeries = Array.from(monthMap.values()).sort((a, b) =>
    a.month.localeCompare(b.month),
  )

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'ledger_visual_analytics',
    totalShipments: records.length,
    primaryCurrency,
    topRules: ruleSavingsPareto.slice(0, 5).map((r) => `${r.ruleCode}:${r.totalDisputedMinor}`),
    lanes: laneBenchmarks.slice(0, 5).map((l) => `${l.laneKey}:${l.medianUnitCostMinor}`),
  })

  return {
    primaryCurrency,
    totalShipments: records.length,
    ruleSavingsPareto,
    laneBenchmarks,
    monthlySeries,
    evidenceStamp,
  }
}
