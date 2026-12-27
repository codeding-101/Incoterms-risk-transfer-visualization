import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import type { AuditCategory, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { formatMoney, toMinor } from '@/domain/primitives/money'

export type CreepTrendStatus = 'spiking' | 'rising' | 'stable' | 'declining'

export type ForwarderRenewalTier = 'preferred' | 'watchlist' | 'rebid'

export interface SpendAuditRecordInput {
  id: string
  savedAt: string
  shipmentRef: string
  forwarderName: string
  originPortCode?: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  actualRecoveredMinor?: number
  counts: { error: number; warning: number; advisory: number }
  categoryCounts: Partial<Record<AuditCategory, number>>
  shipment: ShipmentContext
  billItems: BillLineItem[]
}

export interface ChargeCreepTrend {
  key: string
  canonicalId: string
  labelZh: string
  labelEn: string
  originPortCode: string
  equipmentLabel: string
  currency: CurrencyCode
  unit: BillingUnit
  shipmentCount: number
  forwarders: string[]
  firstDate: string
  latestDate: string
  firstUnitPriceMinor: number
  latestUnitPriceMinor: number
  medianUnitPriceMinor: number
  minUnitPriceMinor: number
  maxUnitPriceMinor: number
  driftPct: number
  status: CreepTrendStatus
}

export interface ForwarderRenewalInput {
  forwarderName: string
  currency: CurrencyCode
  auditCount: number
  cleanRatePct: number
  totalBilledMinor: number
  totalSavedMinor: number
  realizedRecoveredMinor: number
  recoveryRatePct: number | null
  overchargeRatePct: number
  integrityScore: number
  grade: 'A+' | 'A' | 'B' | 'C' | 'D'
}

export interface ForwarderRenewalRecommendation extends ForwarderRenewalInput {
  tier: ForwarderRenewalTier
  actionZh: string
  actionEn: string
}

export interface SpendIntelligenceReport {
  totalAudits: number
  cleanAuditCount: number
  cleanRatePct: number
  chargeCreepTrends: ChargeCreepTrend[]
  spikingChargeCount: number
  risingChargeCount: number
  forwarderRenewals: ForwarderRenewalRecommendation[]
  evidenceStamp: AuditEvidenceStamp
}

function classifyDriftStatus(driftPct: number): CreepTrendStatus {
  if (driftPct >= 15) return 'spiking'
  if (driftPct >= 5) return 'rising'
  if (driftPct <= -5) return 'declining'
  return 'stable'
}

function classifyRenewalTier(fwd: ForwarderRenewalInput): ForwarderRenewalRecommendation {
  if (fwd.grade === 'A+' || fwd.grade === 'A') {
    return {
      ...fwd,
      tier: 'preferred',
      actionZh: '优先续约（账单规范，建议锁定年度框架协议价）',
      actionEn: 'Preferred — recommend annual renewal with locked contract rate card',
    }
  }
  if (fwd.grade === 'D' || (fwd.overchargeRatePct >= 12 && (fwd.recoveryRatePct ?? 100) < 50)) {
    return {
      ...fwd,
      tier: 'rebid',
      actionZh: '建议招标替换（多收率高或核减追回配合度差）',
      actionEn: 'Rebid / Replace — excessive overcharge rate or poor Credit Note recovery',
    }
  }
  return {
    ...fwd,
    tier: 'watchlist',
    actionZh: '观察名单（须配置 R4 协议价库并坚持付前逐票核减）',
    actionEn: 'Watchlist — enforce R4 Contract Rate Card & pre-payment audit',
  }
}

/**
 * Pure deterministic CFO Spend Intelligence & Historical Charge-Creep Analyzer.
 * Tracks multi-shipment unit-price drift by (originPort, equipment, charge, currency, unit),
 * computes renewal grading tiers, and seals the executive summary with an offline SHA-256 stamp.
 */
export function computeSpendIntelligence(
  records: SpendAuditRecordInput[],
  forwarderStats: ForwarderRenewalInput[],
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): SpendIntelligenceReport {
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)

  // Sort chronologically ascending so earliest -> latest drift direction is exact
  const sorted = [...records].sort((a, b) => a.savedAt.localeCompare(b.savedAt))

  interface BucketPoint {
    date: string
    shipmentRef: string
    forwarder: string
    unitPriceMinor: number
  }

  const buckets = new Map<
    string,
    {
      canonicalId: string
      labelZh: string
      labelEn: string
      originPortCode: string
      equipmentLabel: string
      currency: CurrencyCode
      unit: BillingUnit
      points: BucketPoint[]
    }
  >()

  let cleanAuditCount = 0
  for (const rec of sorted) {
    if (rec.totalHardDisputedMinor === 0 && rec.counts.error === 0) {
      cleanAuditCount += 1
    }
    const port = (rec.originPortCode ?? rec.shipment.originPortCode ?? 'ALL').toUpperCase()
    const eq =
      rec.shipment.transportMode === 'FCL'
        ? (rec.shipment.containerSize ?? '40HQ')
        : rec.shipment.transportMode
    const dateStr = (rec.shipment.shipmentDate || rec.savedAt).slice(0, 10)

    // Deduplicate same charge within a single shipment (take minimum positive unit price)
    const perRecMin = new Map<
      string,
      {
        canonicalId: string
        labelZh: string
        labelEn: string
        currency: CurrencyCode
        unit: BillingUnit
        unitPriceMinor: number
      }
    >()

    for (const item of rec.billItems) {
      if (item.billedAmount <= 0 || item.unitPrice <= 0) continue
      const norm = normalizer.normalize(item.rawName)
      if (!norm.canonicalId || !norm.entry) continue
      const unitPriceMinor = toMinor(item.unitPrice, item.currency)
      if (unitPriceMinor <= 0) continue

      const subKey = `${norm.canonicalId}::${item.currency}::${item.unit}`
      const existing = perRecMin.get(subKey)
      if (!existing || unitPriceMinor < existing.unitPriceMinor) {
        perRecMin.set(subKey, {
          canonicalId: norm.canonicalId,
          labelZh: norm.entry.nameZh,
          labelEn: norm.entry.nameEn,
          currency: item.currency,
          unit: item.unit,
          unitPriceMinor,
        })
      }
    }

    for (const entry of perRecMin.values()) {
      const key = `${port}::${eq}::${entry.canonicalId}::${entry.currency}::${entry.unit}`
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = {
          canonicalId: entry.canonicalId,
          labelZh: entry.labelZh,
          labelEn: entry.labelEn,
          originPortCode: port,
          equipmentLabel: eq,
          currency: entry.currency,
          unit: entry.unit,
          points: [],
        }
        buckets.set(key, bucket)
      }
      bucket.points.push({
        date: dateStr,
        shipmentRef: rec.shipmentRef,
        forwarder: rec.forwarderName,
        unitPriceMinor: entry.unitPriceMinor,
      })
    }
  }

  const chargeCreepTrends: ChargeCreepTrend[] = []
  for (const [key, b] of buckets.entries()) {
    if (b.points.length < 2) continue
    const first = b.points[0]!
    const latest = b.points[b.points.length - 1]!
    const sortedPrices = b.points.map((p) => p.unitPriceMinor).sort((x, y) => x - y)
    const mid = Math.floor(sortedPrices.length / 2)
    const medianUnitPriceMinor =
      sortedPrices.length % 2 === 1
        ? sortedPrices[mid]!
        : Math.round((sortedPrices[mid - 1]! + sortedPrices[mid]!) / 2)

    const driftPct = Number(
      (((latest.unitPriceMinor - first.unitPriceMinor) / first.unitPriceMinor) * 100).toFixed(1),
    )

    chargeCreepTrends.push({
      key,
      canonicalId: b.canonicalId,
      labelZh: b.labelZh,
      labelEn: b.labelEn,
      originPortCode: b.originPortCode,
      equipmentLabel: b.equipmentLabel,
      currency: b.currency,
      unit: b.unit,
      shipmentCount: b.points.length,
      forwarders: Array.from(new Set(b.points.map((p) => p.forwarder))),
      firstDate: first.date,
      latestDate: latest.date,
      firstUnitPriceMinor: first.unitPriceMinor,
      latestUnitPriceMinor: latest.unitPriceMinor,
      medianUnitPriceMinor,
      minUnitPriceMinor: sortedPrices[0]!,
      maxUnitPriceMinor: sortedPrices[sortedPrices.length - 1]!,
      driftPct,
      status: classifyDriftStatus(driftPct),
    })
  }

  chargeCreepTrends.sort((a, b) => b.driftPct - a.driftPct)

  const forwarderRenewals = forwarderStats.map(classifyRenewalTier)
  const cleanRatePct =
    records.length > 0 ? Math.round((cleanAuditCount / records.length) * 100) : 100

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'cfo_executive_spend_report',
    totalAudits: records.length,
    cleanAuditCount,
    recordRefs: sorted.map((r) => `${r.id}:${r.totalBilledMinor}:${r.totalHardDisputedMinor}`),
    spikingKeys: chargeCreepTrends
      .filter((t) => t.status === 'spiking')
      .map((t) => `${t.key}:${t.driftPct}`),
  })

  return {
    totalAudits: records.length,
    cleanAuditCount,
    cleanRatePct,
    chargeCreepTrends,
    spikingChargeCount: chargeCreepTrends.filter((t) => t.status === 'spiking').length,
    risingChargeCount: chargeCreepTrends.filter((t) => t.status === 'rising').length,
    forwarderRenewals,
    evidenceStamp,
  }
}

/**
 * Generates a boardroom-ready bilingual Markdown executive brief for CFO / Procurement reviews.
 */
export function buildExecutiveMarkdownBrief(params: {
  locale: 'zh' | 'en'
  companyName: string
  periodLabel: string
  savingsByCurrency: Array<{
    currency: CurrencyCode
    totalBilledMinor: number
    totalHardSavedMinor: number
    realizedSavedMinor: number
    auditCount: number
  }>
  intelligence: SpendIntelligenceReport
}): string {
  const { locale, companyName, periodLabel, savingsByCurrency, intelligence } = params
  const isZh = locale === 'zh'
  const lines: string[] = []

  lines.push(
    isZh
      ? `# 国际物流运费审计与货代评估执行简报 — ${companyName}`
      : `# Freight Audit & Forwarder Renewal Executive Brief — ${companyName}`,
  )
  lines.push(
    isZh
      ? `> 统计周期：${periodLabel} · 归档审计 ${intelligence.totalAudits} 票 · 账单洁净率 ${intelligence.cleanRatePct}% · SHA-256: \`${intelligence.evidenceStamp.shortCode}\``
      : `> Period: ${periodLabel} · ${intelligence.totalAudits} Archived Audits · Clean-Bill Rate ${intelligence.cleanRatePct}% · SHA-256: \`${intelligence.evidenceStamp.shortCode}\``,
  )
  lines.push('')

  lines.push(isZh ? '## 一、分币种审计与追回汇总' : '## 1. Multi-Currency Audit & Recovery Summary')
  for (const s of savingsByCurrency) {
    const recPct =
      s.totalHardSavedMinor > 0
        ? ((s.realizedSavedMinor / s.totalHardSavedMinor) * 100).toFixed(1)
        : '—'
    lines.push(
      isZh
        ? `- **${s.currency}**（${s.auditCount} 票）：审单总额 ${formatMoney(s.totalBilledMinor, s.currency)} ｜ 检出多收 ${formatMoney(s.totalHardSavedMinor, s.currency)} ｜ 实收 Credit Note ${formatMoney(s.realizedSavedMinor, s.currency)}（追回率 ${recPct}%）`
        : `- **${s.currency}** (${s.auditCount} audits): Billed ${formatMoney(s.totalBilledMinor, s.currency)} | Disputed ${formatMoney(s.totalHardSavedMinor, s.currency)} | Realized CN ${formatMoney(s.realizedSavedMinor, s.currency)} (Recovery ${recPct}%)`,
    )
  }

  if (intelligence.forwarderRenewals.length > 0) {
    lines.push('')
    lines.push(isZh ? '## 二、货代合规评级与续约建议' : '## 2. Forwarder Scorecard & Renewal Recommendations')
    for (const f of intelligence.forwarderRenewals) {
      lines.push(
        isZh
          ? `- **${f.forwarderName}** [${f.grade} / ${f.integrityScore}分]：${f.auditCount} 票，多收率 ${f.overchargeRatePct}%，实追 ${formatMoney(f.realizedRecoveredMinor, f.currency)} — ${f.actionZh}`
          : `- **${f.forwarderName}** [${f.grade} / ${f.integrityScore}]: ${f.auditCount} audits, ${f.overchargeRatePct}% overcharge, realized ${formatMoney(f.realizedRecoveredMinor, f.currency)} — ${f.actionEn}`,
      )
    }
  }

  const creepAlerts = intelligence.chargeCreepTrends.filter(
    (t) => t.status === 'spiking' || t.status === 'rising',
  )
  if (creepAlerts.length > 0) {
    lines.push('')
    lines.push(isZh ? '## 三、同航线历史单价暗涨预警 (R16)' : '## 3. Historical Lane Rate-Creep Alerts (R16)')
    for (const t of creepAlerts.slice(0, 8)) {
      lines.push(
        `- **${isZh ? t.labelZh : t.labelEn}** (${t.originPortCode} · ${t.equipmentLabel}, ${t.shipmentCount} B/Ls): ${formatMoney(t.firstUnitPriceMinor, t.currency)} → ${formatMoney(t.latestUnitPriceMinor, t.currency)} (**+${t.driftPct}%**)`,
      )
    }
  }

  return lines.join('\n')
}
