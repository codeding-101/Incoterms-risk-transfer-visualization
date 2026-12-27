import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { convertMinorCurrency, formatMoney, toMinor } from '@/domain/primitives/money'
import { runFreightAudit } from './auditPipeline'
import type { AuditReport, BillLineItem, ShipmentContext } from './types'

export type RevisionChangeKind =
  | 'stealth_increase'
  | 'newly_injected'
  | 'unchanged_disputed'
  | 'reduced'
  | 'resolved_removed'
  | 'unchanged_clean'

export type RevisionVerdict =
  | 'bait_and_switch_detected'
  | 'incomplete_revision'
  | 'clean_revision'

export interface RevisionDiffRow {
  id: string
  kind: RevisionChangeKind
  canonicalId: string | null
  labelZh: string
  labelEn: string
  baselineName?: string
  revisedName?: string
  baselineSettlementMinor: number
  revisedSettlementMinor: number
  /** `revised - baseline` (positive = stealth increase / new charge; negative = reduction / removal). */
  deltaSettlementMinor: number
  baselineFxRate?: number
  revisedFxRate?: number
  baselineHardDisputedMinor: number
  revisedHardDisputedMinor: number
  noteZh: string
  noteEn: string
}

export interface RevisionDiffReport {
  settlementCurrency: CurrencyCode
  baselineTotalMinor: number
  revisedTotalMinor: number
  /** `revisedTotalMinor - baselineTotalMinor` (negative indicates net invoice reduction). */
  netDeltaMinor: number
  totalReducedMinor: number
  totalStealthAddedMinor: number
  unresolvedDisputedCount: number
  hasBaitAndSwitch: boolean
  verdict: RevisionVerdict
  counts: Record<RevisionChangeKind, number>
  rows: RevisionDiffRow[]
}

const CHANGE_PRIORITY: Record<RevisionChangeKind, number> = {
  stealth_increase: 0,
  newly_injected: 1,
  unchanged_disputed: 2,
  reduced: 3,
  resolved_removed: 4,
  unchanged_clean: 5,
}

function normKeyText(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9\u4E00-\u9FFF]+/g, '')
}

function computeLineSettlementMinor(item: BillLineItem, shipment: ShipmentContext): number {
  const ccy = shipment.settlementCurrency
  if (item.billedSettlementAmount !== undefined) {
    return toMinor(item.billedSettlementAmount, ccy)
  }
  const origMinor = toMinor(item.billedAmount, item.currency)
  const fx =
    item.currency === ccy
      ? 1
      : item.billedFxRate && item.billedFxRate > 0
        ? item.billedFxRate
        : shipment.benchmarkFxRates[item.currency] && shipment.benchmarkFxRates[item.currency]! > 0
          ? shipment.benchmarkFxRates[item.currency]!
          : 1
  return convertMinorCurrency(origMinor, item.currency, ccy, fx)
}

function buildMatchKey(
  item: BillLineItem,
  canonicalId: string | null,
): string {
  const chargePart = canonicalId ?? `RAW:${normKeyText(item.rawName)}`
  const cntrPart = (item.containerNo ?? '').trim().toUpperCase().replace(/[\s-]+/g, '')
  const blPart = (item.blNo ?? '').trim().toUpperCase()
  return `${chargePart}::${cntrPart}::${blPart}`
}

/**
 * Pure deterministic Invoice Revision Diff engine (`v1` original vs `v2` revised Debit Note).
 * Detects whether disputed items were genuinely fixed and exposes stealth bait-and-switch tactics
 * (quietly hiking FX rates, inflating unaffected fees, or injecting brand-new surcharges in v2).
 */
export function diffBillRevisions(params: {
  shipment: ShipmentContext
  baselineItems: BillLineItem[]
  revisedItems: BillLineItem[]
  baselineReport?: AuditReport
  revisedReport?: AuditReport
  rulesPack?: RulesPack
}): RevisionDiffReport {
  const { shipment, baselineItems, revisedItems } = params
  const rulesPack = params.rulesPack ?? DEFAULT_RULES_PACK
  const ccy = shipment.settlementCurrency
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)

  const baselineReport =
    params.baselineReport ??
    runFreightAudit({ shipment, billItems: baselineItems }, { rulesPack })
  const revisedReport =
    params.revisedReport ??
    runFreightAudit({ shipment, billItems: revisedItems }, { rulesPack })

  const baseHardByLine = new Map(
    baselineReport.lineSummaries.map((s) => [s.lineItemId, s.hardDisputedMinor]),
  )
  const revHardByLine = new Map(
    revisedReport.lineSummaries.map((s) => [s.lineItemId, s.hardDisputedMinor]),
  )

  interface PreparedEntry {
    item: BillLineItem
    canonicalId: string | null
    labelZh: string
    labelEn: string
    settlementMinor: number
    hardDisputedMinor: number
    matchKey: string
  }

  const prepare = (items: BillLineItem[], hardMap: Map<string, number>): PreparedEntry[] =>
    items.map((item) => {
      const norm = normalizer.normalize(item.rawName)
      return {
        item,
        canonicalId: norm.canonicalId,
        labelZh: norm.entry?.nameZh ?? item.rawName,
        labelEn: norm.entry?.nameEn ?? item.rawName,
        settlementMinor: computeLineSettlementMinor(item, shipment),
        hardDisputedMinor: hardMap.get(item.id) ?? 0,
        matchKey: buildMatchKey(item, norm.canonicalId),
      }
    })

  const basePrepared = prepare(baselineItems, baseHardByLine)
  const revPrepared = prepare(revisedItems, revHardByLine)

  // Group revised entries into FIFO queues by matchKey so duplicate charges align cleanly in order
  const revQueueByKey = new Map<string, PreparedEntry[]>()
  for (const r of revPrepared) {
    const q = revQueueByKey.get(r.matchKey) ?? []
    q.push(r)
    revQueueByKey.set(r.matchKey, q)
  }

  const rows: RevisionDiffRow[] = []

  for (const b of basePrepared) {
    const q = revQueueByKey.get(b.matchKey)
    const matched = q && q.length > 0 ? q.shift()! : undefined

    if (!matched) {
      rows.push({
        id: `diff-rem-${b.item.id}`,
        kind: 'resolved_removed',
        canonicalId: b.canonicalId,
        labelZh: b.labelZh,
        labelEn: b.labelEn,
        baselineName: b.item.rawName,
        baselineSettlementMinor: b.settlementMinor,
        revisedSettlementMinor: 0,
        deltaSettlementMinor: -b.settlementMinor,
        baselineFxRate: b.item.billedFxRate,
        baselineHardDisputedMinor: b.hardDisputedMinor,
        revisedHardDisputedMinor: 0,
        noteZh:
          b.hardDisputedMinor > 0
            ? `初版争议项已被全额移除，核减 ${formatMoney(b.settlementMinor, ccy)}。`
            : `更正版已删除此行（减少 ${formatMoney(b.settlementMinor, ccy)}）。`,
        noteEn:
          b.hardDisputedMinor > 0
            ? `Disputed v1 charge removed in v2 (−${formatMoney(b.settlementMinor, ccy)}).`
            : `Line item removed in v2 (−${formatMoney(b.settlementMinor, ccy)}).`,
      })
      continue
    }

    const delta = matched.settlementMinor - b.settlementMinor
    const fxIncreased =
      b.item.billedFxRate !== undefined &&
      matched.item.billedFxRate !== undefined &&
      matched.item.billedFxRate > b.item.billedFxRate

    if (delta > 0) {
      const fxNoteZh = fxIncreased
        ? `（折算汇率从 ${b.item.billedFxRate} 暗涨至 ${matched.item.billedFxRate}）`
        : ''
      const fxNoteEn = fxIncreased
        ? ` (FX quietly hiked from ${b.item.billedFxRate} to ${matched.item.billedFxRate})`
        : ''
      rows.push({
        id: `diff-inc-${b.item.id}-${matched.item.id}`,
        kind: 'stealth_increase',
        canonicalId: b.canonicalId,
        labelZh: b.labelZh,
        labelEn: b.labelEn,
        baselineName: b.item.rawName,
        revisedName: matched.item.rawName,
        baselineSettlementMinor: b.settlementMinor,
        revisedSettlementMinor: matched.settlementMinor,
        deltaSettlementMinor: delta,
        baselineFxRate: b.item.billedFxRate,
        revisedFxRate: matched.item.billedFxRate,
        baselineHardDisputedMinor: b.hardDisputedMinor,
        revisedHardDisputedMinor: matched.hardDisputedMinor,
        noteZh: `更正版反向加价 +${formatMoney(delta, ccy)}${fxNoteZh}，存在回潮暗涨风险！`,
        noteEn: `Revised invoice silently increased by +${formatMoney(delta, ccy)}${fxNoteEn}!`,
      })
    } else if (delta < 0) {
      rows.push({
        id: `diff-red-${b.item.id}-${matched.item.id}`,
        kind: 'reduced',
        canonicalId: b.canonicalId,
        labelZh: b.labelZh,
        labelEn: b.labelEn,
        baselineName: b.item.rawName,
        revisedName: matched.item.rawName,
        baselineSettlementMinor: b.settlementMinor,
        revisedSettlementMinor: matched.settlementMinor,
        deltaSettlementMinor: delta,
        baselineFxRate: b.item.billedFxRate,
        revisedFxRate: matched.item.billedFxRate,
        baselineHardDisputedMinor: b.hardDisputedMinor,
        revisedHardDisputedMinor: matched.hardDisputedMinor,
        noteZh:
          matched.hardDisputedMinor > 0
            ? `已调减 ${formatMoney(-delta, ccy)}，但更正版仍残留 ${formatMoney(matched.hardDisputedMinor, ccy)} 待核减。`
            : `已按要求下调 ${formatMoney(-delta, ccy)}。`,
        noteEn:
          matched.hardDisputedMinor > 0
            ? `Reduced by ${formatMoney(-delta, ccy)}, but ${formatMoney(matched.hardDisputedMinor, ccy)} discrepancy remains.`
            : `Reduced by ${formatMoney(-delta, ccy)} in v2.`,
      })
    } else if (b.hardDisputedMinor > 0 || matched.hardDisputedMinor > 0) {
      rows.push({
        id: `diff-unres-${b.item.id}-${matched.item.id}`,
        kind: 'unchanged_disputed',
        canonicalId: b.canonicalId,
        labelZh: b.labelZh,
        labelEn: b.labelEn,
        baselineName: b.item.rawName,
        revisedName: matched.item.rawName,
        baselineSettlementMinor: b.settlementMinor,
        revisedSettlementMinor: matched.settlementMinor,
        deltaSettlementMinor: 0,
        baselineFxRate: b.item.billedFxRate,
        revisedFxRate: matched.item.billedFxRate,
        baselineHardDisputedMinor: b.hardDisputedMinor,
        revisedHardDisputedMinor: matched.hardDisputedMinor,
        noteZh: `初版异议项在更正版中分文未改（仍多收 ${formatMoney(Math.max(b.hardDisputedMinor, matched.hardDisputedMinor), ccy)}），须二次催改。`,
        noteEn: `Disputed line unchanged in v2 (${formatMoney(Math.max(b.hardDisputedMinor, matched.hardDisputedMinor), ccy)} still overbilled).`,
      })
    } else {
      rows.push({
        id: `diff-clean-${b.item.id}-${matched.item.id}`,
        kind: 'unchanged_clean',
        canonicalId: b.canonicalId,
        labelZh: b.labelZh,
        labelEn: b.labelEn,
        baselineName: b.item.rawName,
        revisedName: matched.item.rawName,
        baselineSettlementMinor: b.settlementMinor,
        revisedSettlementMinor: matched.settlementMinor,
        deltaSettlementMinor: 0,
        baselineFxRate: b.item.billedFxRate,
        revisedFxRate: matched.item.billedFxRate,
        baselineHardDisputedMinor: 0,
        revisedHardDisputedMinor: 0,
        noteZh: '金额与汇率维持一致。',
        noteEn: 'Amount & FX unchanged.',
      })
    }
  }

  // Remaining unmatched revised items are newly injected charges in v2!
  for (const queue of revQueueByKey.values()) {
    for (const r of queue) {
      if (r.settlementMinor <= 0) continue
      rows.push({
        id: `diff-new-${r.item.id}`,
        kind: 'newly_injected',
        canonicalId: r.canonicalId,
        labelZh: r.labelZh,
        labelEn: r.labelEn,
        revisedName: r.item.rawName,
        baselineSettlementMinor: 0,
        revisedSettlementMinor: r.settlementMinor,
        deltaSettlementMinor: r.settlementMinor,
        revisedFxRate: r.item.billedFxRate,
        baselineHardDisputedMinor: 0,
        revisedHardDisputedMinor: r.hardDisputedMinor,
        noteZh: `初版 v1 不存在的新增费用项「${r.item.rawName}」(+${formatMoney(r.settlementMinor, ccy)})，疑似变相转嫁核减额！`,
        noteEn: `Brand-new charge "${r.item.rawName}" (+${formatMoney(r.settlementMinor, ccy)}) injected into v2 without appearing in v1!`,
      })
    }
  }

  rows.sort((a, b) => {
    const pDiff = CHANGE_PRIORITY[a.kind] - CHANGE_PRIORITY[b.kind]
    if (pDiff !== 0) return pDiff
    return Math.abs(b.deltaSettlementMinor) - Math.abs(a.deltaSettlementMinor)
  })

  const counts: Record<RevisionChangeKind, number> = {
    stealth_increase: 0,
    newly_injected: 0,
    unchanged_disputed: 0,
    reduced: 0,
    resolved_removed: 0,
    unchanged_clean: 0,
  }
  let totalReducedMinor = 0
  let totalStealthAddedMinor = 0
  for (const row of rows) {
    counts[row.kind] += 1
    if (row.deltaSettlementMinor < 0) totalReducedMinor += -row.deltaSettlementMinor
    if (row.kind === 'stealth_increase' || row.kind === 'newly_injected') {
      totalStealthAddedMinor += row.deltaSettlementMinor
    }
  }

  const baselineTotalMinor = basePrepared.reduce((s, r) => s + Math.max(0, r.settlementMinor), 0)
  const revisedTotalMinor = revPrepared.reduce((s, r) => s + Math.max(0, r.settlementMinor), 0)
  const hasBaitAndSwitch = counts.stealth_increase > 0 || counts.newly_injected > 0
  const verdict: RevisionVerdict = hasBaitAndSwitch
    ? 'bait_and_switch_detected'
    : counts.unchanged_disputed > 0
      ? 'incomplete_revision'
      : 'clean_revision'

  return {
    settlementCurrency: ccy,
    baselineTotalMinor,
    revisedTotalMinor,
    netDeltaMinor: revisedTotalMinor - baselineTotalMinor,
    totalReducedMinor,
    totalStealthAddedMinor,
    unresolvedDisputedCount: counts.unchanged_disputed,
    hasBaitAndSwitch,
    verdict,
    counts,
    rows,
  }
}

/**
 * Generates a realistic "bait-and-switch" v2 revised Debit Note from a v1 baseline
 * (removes one surcharge, reduces DOC, but quietly hikes USD FX rate and injects a new admin fee)
 * so users can test the Invoice Revision Diff workflow in 1 click.
 */
export function buildSampleBaitAndSwitchV2(baselineItems: BillLineItem[]): BillLineItem[] {
  const next: BillLineItem[] = []
  let removedOne = false
  let hikedFx = false

  for (const item of baselineItems) {
    const upper = item.rawName.toUpperCase()
    if (!removedOne && (upper.includes('LSS') || upper.includes('PSS'))) {
      removedOne = true
      continue
    }
    if (upper.includes('DOC') && item.quantity > 1) {
      next.push({
        ...item,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: item.unitPrice,
        billedSettlementAmount: undefined,
      })
      continue
    }
    if (!hikedFx && item.currency === 'USD' && item.billedFxRate && item.billedFxRate > 0) {
      hikedFx = true
      next.push({
        ...item,
        billedFxRate: Number((item.billedFxRate + 0.08).toFixed(2)),
        billedSettlementAmount: undefined,
      })
      continue
    }
    next.push({ ...item })
  }

  next.push({
    id: `v2-injected-${Date.now()}`,
    rawName: '改单综合操作费 (Revised Admin Handling)',
    currency: 'CNY',
    unitPrice: 850,
    quantity: 1,
    unit: 'per_bl',
    billedAmount: 850,
  })
  return next
}

/**
 * Generates a ready-to-send Round-2 Pushback Email citing stealth increases, newly injected fees,
 * and unresolved v1 discrepancies discovered by `diffBillRevisions`.
 */
export function buildSecondRoundPushbackText(
  diff: RevisionDiffReport,
  shipment: ShipmentContext,
  language: 'zh' | 'en' | 'bilingual' = 'zh',
): string {
  const ccy = diff.settlementCurrency
  const isEn = language === 'en'
  const isBi = language === 'bilingual'
  const ref = shipment.shipmentRef?.trim() || 'N/A'
  const fwd = shipment.forwarderName?.trim() || (isEn ? 'Billing Team' : '贵司财务/操作团队')
  const lines: string[] = []

  if (isEn) {
    lines.push(`Subject: Round-2 Invoice Audit Pushback (v1 vs v2 Discrepancies) — Ref: ${ref}`)
    lines.push('')
    lines.push(`Dear ${fwd},`)
    lines.push('')
    lines.push(
      `We compared your revised Debit Note (v2: ${formatMoney(diff.revisedTotalMinor, ccy)}) line-by-line against the original invoice (v1: ${formatMoney(diff.baselineTotalMinor, ccy)}). Before payment can be approved, please address the following items:`,
    )
  } else if (isBi) {
    lines.push(`主题 / Subject: 更正账单二轮逐项复核异议函 / Round-2 Invoice Revision Pushback — ${ref}`)
    lines.push('')
    lines.push(`致 ${fwd} / Dear Billing Team：`)
    lines.push('')
    lines.push(
      `我司已将贵司发回的更正账单 v2（${formatMoney(diff.revisedTotalMinor, ccy)}）与初版账单 v1（${formatMoney(diff.baselineTotalMinor, ccy)}）逐项比对，发现以下问题须再次更正后方可安排付款：`,
    )
  } else {
    lines.push(`主题：更正账单二轮逐项复核催改函 — 单号 ${ref}`)
    lines.push('')
    lines.push(`致 ${fwd}：`)
    lines.push('')
    lines.push(
      `我司已对贵司发回的更正版账单 v2（${formatMoney(diff.revisedTotalMinor, ccy)}）与初版账单 v1（${formatMoney(diff.baselineTotalMinor, ccy)}）完成逐项复核，现发现以下异常项须重新修正：`,
    )
  }

  const baitRows = diff.rows.filter(
    (r) => r.kind === 'stealth_increase' || r.kind === 'newly_injected',
  )
  const unresRows = diff.rows.filter((r) => r.kind === 'unchanged_disputed')

  if (baitRows.length > 0) {
    lines.push('')
    lines.push(
      isEn
        ? `1. Unauthorized Increases / Newly Injected Charges in v2 (+${formatMoney(diff.totalStealthAddedMinor, ccy)})`
        : isBi
          ? `一、更正版暗涨 / 新增未约定费用 (+${formatMoney(diff.totalStealthAddedMinor, ccy)}) / Unauthorized v2 Additions`
          : `一、更正版反向暗涨 / 新增未约定费用（合计 +${formatMoney(diff.totalStealthAddedMinor, ccy)}）`,
    )
    baitRows.forEach((r, idx) => {
      lines.push(
        `  ${idx + 1}. ${isEn ? r.labelEn : r.labelZh}: v1 ${formatMoney(r.baselineSettlementMinor, ccy)} -> v2 ${formatMoney(r.revisedSettlementMinor, ccy)} (+${formatMoney(r.deltaSettlementMinor, ccy)}) — ${isEn ? r.noteEn : r.noteZh}`,
      )
    })
  }

  if (unresRows.length > 0) {
    lines.push('')
    lines.push(
      isEn
        ? `2. Unresolved v1 Disputed Items (${unresRows.length})`
        : isBi
          ? `二、初版争议项仍未修正 (${unresRows.length} 项) / Unresolved v1 Items`
          : `二、初版争议项仍未修正（共 ${unresRows.length} 项）`,
    )
    unresRows.forEach((r, idx) => {
      lines.push(
        `  ${idx + 1}. ${isEn ? r.labelEn : r.labelZh}: ${formatMoney(r.revisedSettlementMinor, ccy)} — ${isEn ? r.noteEn : r.noteZh}`,
      )
    })
  }

  lines.push('')
  lines.push(
    isEn
      ? 'Please remove all unauthorized v2 additions, resolve the remaining v1 discrepancies, and reissue a clean final Debit Note / Credit Note.'
      : '请贵司删除更正版中新增及暗涨金额，并将初版未修正异议项一并调整后重发终版账单，感谢配合！',
  )
  return lines.join('\n')
}
