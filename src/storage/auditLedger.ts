import type {
  AuditCategory,
  AuditReport,
  BillLineItem,
  PriorLedgerReference,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import type { FindingDecisionMap } from '@/domain/audit/resolution'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { toMinor } from '@/domain/primitives/money'
import { DEFAULT_RULES_PACK, type CurrencyCode, type IncotermCode, type RulesPack } from '@/rules'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'

export interface LedgerDDSnapshot {
  currency: CurrencyCode
  billedTotalMinor?: number
  strictTotalMinor: number
  auditedTotalMinor: number
  overchargeMinor: number
  input: DDCalculationInput
}

export type LedgerDisputeStatus = 'pending' | 'disputing' | 'recovered' | 'settled'

export interface LedgerRecord {
  id: string
  savedAt: string
  title: string
  shipmentRef: string
  forwarderName: string
  incoterm: IncotermCode
  originPortCode?: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  totalAdvisoryDisputedMinor: number
  auditedPayableMinor: number
  /** Settlement / dispute follow-up workflow state tracked locally in IndexedDB. */
  disputeStatus?: LedgerDisputeStatus
  /** Per-finding auditor resolutions (waived / pending evidence / notes) persisted across sessions. */
  findingDecisions?: FindingDecisionMap
  /** Count of auditor-waived findings when archived. */
  waivedCount?: number
  /** Actual Credit Note / recovered amount recorded by finance (minor units in settlementCurrency). */
  actualRecoveredMinor?: number
  /** Credit Note or Revised Invoice reference number (e.g. CN-202605-088). */
  creditNoteRef?: string
  /** ISO date (YYYY-MM-DD) when this dispute was settled/recovered. */
  settledAt?: string
  counts: {
    error: number
    warning: number
    advisory: number
  }
  categoryCounts: Partial<Record<AuditCategory, number>>
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
  ddSnapshot?: LedgerDDSnapshot
}

export type ForwarderGrade = 'A+' | 'A' | 'B' | 'C' | 'D'

export interface ForwarderStat {
  forwarderName: string
  currency: CurrencyCode
  auditCount: number
  cleanBillCount: number
  cleanRatePct: number
  totalBilledMinor: number
  totalSavedMinor: number
  /** Actual realized Credit Note recovery amount recorded for this forwarder. */
  realizedRecoveredMinor: number
  /** Percentage of claimed overcharges actually recovered (null when totalSavedMinor === 0). */
  recoveryRatePct: number | null
  overchargeRatePct: number
  integrityScore: number
  grade: ForwarderGrade
  topCategories: AuditCategory[]
}

export interface MonthlySavingsPoint {
  month: string
  currency: CurrencyCode
  auditCount: number
  billedMinor: number
  savedMinor: number
}

export interface LedgerAnalytics {
  totalAudits: number
  savingsByCurrency: Array<{
    currency: CurrencyCode
    totalBilledMinor: number
    totalHardSavedMinor: number
    totalDDSavedMinor: number
    realizedSavedMinor: number
    auditCount: number
  }>
  forwarderStats: ForwarderStat[]
  categoryBreakdown: Array<{ category: AuditCategory; count: number }>
  monthlyTrend: MonthlySavingsPoint[]
}

const DB_NAME = 'freightlint-ledger-db'
const DB_VERSION = 1
const STORE_NAME = 'audits'

// In-memory fallback for Node/Vitest or private browsing environments without IndexedDB
let memoryStore: LedgerRecord[] = []

function hasIndexedDB(): boolean {
  try {
    return typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB !== null
  } catch {
    return false
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('savedAt', 'savedAt', { unique: false })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
}

export function createLedgerRecord(params: {
  title?: string
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
  report: AuditReport
  findingDecisions?: FindingDecisionMap
  waivedCount?: number
  ddInput?: DDCalculationInput
  ddResult?: DDCalculationResult
}): LedgerRecord {
  const { shipment, billItems, quoteItems, report, findingDecisions, waivedCount, ddInput, ddResult } = params
  const categoryCounts: Partial<Record<AuditCategory, number>> = {}
  for (const f of report.findings) {
    categoryCounts[f.category] = (categoryCounts[f.category] ?? 0) + 1
  }

  const ref = shipment.shipmentRef?.trim() || `AUDIT-${Date.now().toString().slice(-6)}`
  const forwarder = shipment.forwarderName?.trim() || '未命名货代 / Unspecified'

  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    savedAt: new Date().toISOString(),
    title: params.title?.trim() || `${ref} · ${shipment.incoterm} · ${forwarder}`,
    shipmentRef: ref,
    forwarderName: forwarder,
    incoterm: shipment.incoterm,
    originPortCode: shipment.originPortCode,
    settlementCurrency: report.settlementCurrency,
    totalBilledMinor: report.totalBilledMinor,
    totalHardDisputedMinor: report.totalHardDisputedMinor,
    totalAdvisoryDisputedMinor: report.totalAdvisoryDisputedMinor,
    auditedPayableMinor: report.auditedPayableMinor,
    disputeStatus:
      report.totalHardDisputedMinor > 0 ||
      Boolean(ddResult && (ddResult.overchargeVsBilledMinor ?? ddResult.disputeSavingsMinor) > 0)
        ? 'disputing'
        : 'settled',
    findingDecisions:
      findingDecisions && Object.keys(findingDecisions).length > 0
        ? Object.fromEntries(
            Object.entries(findingDecisions).map(([k, v]) => [k, { ...v }]),
          )
        : undefined,
    waivedCount: waivedCount && waivedCount > 0 ? waivedCount : undefined,
    counts: { ...report.counts },
    categoryCounts,
    shipment: { ...shipment, benchmarkFxRates: { ...shipment.benchmarkFxRates } },
    billItems: billItems.map((b) => ({ ...b })),
    quoteItems: quoteItems.map((q) => ({ ...q })),
    ddSnapshot:
      ddInput && ddResult
        ? {
            currency: ddResult.currency,
            billedTotalMinor: ddResult.billedTotalMinor,
            strictTotalMinor: ddResult.strictTotalMinor,
            auditedTotalMinor: ddResult.auditedTotalMinor,
            overchargeMinor: Math.max(0, ddResult.overchargeVsBilledMinor ?? ddResult.disputeSavingsMinor),
            input: {
              ...ddInput,
              holidays: ddInput.holidays ? [...ddInput.holidays] : [],
              disputedDays: ddInput.disputedDays ? ddInput.disputedDays.map((d) => ({ ...d })) : [],
            },
          }
        : undefined,
  }
}

export async function listLedgerRecords(): Promise<LedgerRecord[]> {
  if (!hasIndexedDB()) {
    return [...memoryStore].sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => {
      const records = (req.result as LedgerRecord[]) ?? []
      records.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      resolve(records)
    }
    req.onerror = () => reject(req.error ?? new Error('Failed to read ledger'))
    tx.oncomplete = () => db.close()
  })
}

export async function saveLedgerRecord(record: LedgerRecord): Promise<void> {
  if (!hasIndexedDB()) {
    const idx = memoryStore.findIndex((r) => r.id === record.id)
    if (idx >= 0) memoryStore[idx] = record
    else memoryStore.unshift(record)
    return
  }
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(record)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error ?? new Error('Failed to save ledger record'))
    }
  })
}

export async function deleteLedgerRecord(id: string): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore = memoryStore.filter((r) => r.id !== id)
    return
  }
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error ?? new Error('Failed to delete ledger record'))
    }
  })
}

export function getEffectiveDisputeStatus(record: LedgerRecord): LedgerDisputeStatus {
  if (record.disputeStatus) return record.disputeStatus
  const hasDispute =
    record.totalHardDisputedMinor > 0 || Boolean(record.ddSnapshot && record.ddSnapshot.overchargeMinor > 0)
  return hasDispute ? 'disputing' : 'settled'
}

export function getEffectiveRealizedMinor(record: LedgerRecord): number {
  if (
    typeof record.actualRecoveredMinor === 'number' &&
    Number.isFinite(record.actualRecoveredMinor) &&
    record.actualRecoveredMinor >= 0
  ) {
    return Math.trunc(record.actualRecoveredMinor)
  }
  const status = getEffectiveDisputeStatus(record)
  return status === 'recovered' || status === 'settled' ? record.totalHardDisputedMinor : 0
}

export async function updateLedgerRecordStatus(
  id: string,
  status: LedgerDisputeStatus,
): Promise<LedgerRecord[]> {
  return updateLedgerRecordSettlement(id, { disputeStatus: status })
}

export async function updateLedgerRecordSettlement(
  id: string,
  patch: {
    disputeStatus?: LedgerDisputeStatus
    actualRecoveredMinor?: number | null
    creditNoteRef?: string | null
    settledAt?: string | null
  },
): Promise<LedgerRecord[]> {
  const all = await listLedgerRecords()
  const target = all.find((r) => r.id === id)
  if (!target) return all
  const nextStatus = patch.disputeStatus ?? getEffectiveDisputeStatus(target)
  const nextRecord: LedgerRecord = {
    ...target,
    disputeStatus: nextStatus,
    actualRecoveredMinor:
      patch.actualRecoveredMinor === undefined
        ? target.actualRecoveredMinor
        : patch.actualRecoveredMinor === null
          ? undefined
          : Math.max(0, Math.trunc(patch.actualRecoveredMinor)),
    creditNoteRef:
      patch.creditNoteRef === undefined
        ? target.creditNoteRef
        : patch.creditNoteRef?.trim() || undefined,
    settledAt:
      patch.settledAt === undefined
        ? (nextStatus === 'recovered' || nextStatus === 'settled') && !target.settledAt
          ? new Date().toISOString().slice(0, 10)
          : target.settledAt
        : patch.settledAt?.trim() || undefined,
  }
  await saveLedgerRecord(nextRecord)
  return listLedgerRecords()
}

export async function clearLedgerRecords(): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore = []
    return
  }
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).clear()
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error ?? new Error('Failed to clear ledger'))
    }
  })
}

export interface LedgerBackupBundle {
  app: 'FreightLint'
  schemaVersion: 1
  exportedAt: string
  records: LedgerRecord[]
}

export function serializeLedgerBackup(records: LedgerRecord[]): string {
  const bundle: LedgerBackupBundle = {
    app: 'FreightLint',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    records,
  }
  return JSON.stringify(bundle, null, 2)
}

export function parseLedgerBackup(rawJson: string): LedgerRecord[] {
  const parsed = JSON.parse(rawJson) as Partial<LedgerBackupBundle>
  if (parsed.app !== 'FreightLint' || !Array.isArray(parsed.records)) {
    throw new Error('Invalid FreightLint backup JSON format')
  }
  return parsed.records.filter(
    (r): r is LedgerRecord =>
      Boolean(r && typeof r.id === 'string' && typeof r.savedAt === 'string' && r.shipment && Array.isArray(r.billItems)),
  )
}

export async function restoreLedgerBackup(
  records: LedgerRecord[],
  mode: 'merge' | 'replace',
): Promise<LedgerRecord[]> {
  if (mode === 'replace') {
    await clearLedgerRecords()
  }
  for (const rec of records) {
    await saveLedgerRecord(rec)
  }
  return listLedgerRecords()
}

function gradeFromScore(score: number): ForwarderGrade {
  if (score >= 95) return 'A+'
  if (score >= 85) return 'A'
  if (score >= 70) return 'B'
  if (score >= 50) return 'C'
  return 'D'
}

/**
 * Computes pure multi-currency-safe ledger analytics:
 * cumulative savings per currency, forwarder integrity scorecards (0-100 / A+-D),
 * top discrepancy categories, and monthly leak/recovery trend.
 */
export function computeLedgerAnalytics(records: LedgerRecord[]): LedgerAnalytics {
  const ccyMap = new Map<
    CurrencyCode,
    {
      currency: CurrencyCode
      totalBilledMinor: number
      totalHardSavedMinor: number
      totalDDSavedMinor: number
      realizedSavedMinor: number
      auditCount: number
    }
  >()
    const forwarderAcc = new Map<
    string,
    {
      forwarderName: string
      currency: CurrencyCode
      auditCount: number
      cleanBillCount: number
      totalErrors: number
      totalBilledMinor: number
      totalSavedMinor: number
      realizedRecoveredMinor: number
      catCounts: Map<AuditCategory, number>
    }
  >()
  const catMap = new Map<AuditCategory, number>()
  const monthMap = new Map<string, MonthlySavingsPoint>()

  for (const rec of records) {
    // Currency summary (never mix currencies)
    const effectiveStatus = getEffectiveDisputeStatus(rec)
    const isRealized = effectiveStatus === 'recovered' || effectiveStatus === 'settled'
    const recRealizedMinor = getEffectiveRealizedMinor(rec)
    const cEntry = ccyMap.get(rec.settlementCurrency) ?? {
      currency: rec.settlementCurrency,
      totalBilledMinor: 0,
      totalHardSavedMinor: 0,
      totalDDSavedMinor: 0,
      realizedSavedMinor: 0,
      auditCount: 0,
    }
    cEntry.totalBilledMinor += rec.totalBilledMinor
    cEntry.totalHardSavedMinor += rec.totalHardDisputedMinor
    cEntry.realizedSavedMinor += recRealizedMinor
    cEntry.auditCount += 1
    ccyMap.set(rec.settlementCurrency, cEntry)

    if (rec.ddSnapshot && rec.ddSnapshot.overchargeMinor > 0) {
      const ddCcy = rec.ddSnapshot.currency
      const ddEntry = ccyMap.get(ddCcy) ?? {
        currency: ddCcy,
        totalBilledMinor: 0,
        totalHardSavedMinor: 0,
        totalDDSavedMinor: 0,
        realizedSavedMinor: 0,
        auditCount: 0,
      }
      ddEntry.totalDDSavedMinor += rec.ddSnapshot.overchargeMinor
      if (isRealized) {
        ddEntry.realizedSavedMinor += rec.ddSnapshot.overchargeMinor
      }
      ccyMap.set(ddCcy, ddEntry)
    }

    // Monthly trend keyed by YYYY-MM + currency
    const monthTag = (rec.savedAt || '').slice(0, 7) || 'Unknown'
    const mKey = `${monthTag}::${rec.settlementCurrency}`
    const mPoint = monthMap.get(mKey) ?? {
      month: monthTag,
      currency: rec.settlementCurrency,
      auditCount: 0,
      billedMinor: 0,
      savedMinor: 0,
    }
    mPoint.auditCount += 1
    mPoint.billedMinor += rec.totalBilledMinor
    mPoint.savedMinor +=
      rec.totalHardDisputedMinor +
      (rec.ddSnapshot && rec.ddSnapshot.currency === rec.settlementCurrency
        ? rec.ddSnapshot.overchargeMinor
        : 0)
    monthMap.set(mKey, mPoint)

    // Forwarder scorecard accumulator keyed by forwarderName + currency
    const fKey = `${rec.forwarderName}::${rec.settlementCurrency}`
    const fAcc = forwarderAcc.get(fKey) ?? {
      forwarderName: rec.forwarderName,
      currency: rec.settlementCurrency,
      auditCount: 0,
      cleanBillCount: 0,
      totalErrors: 0,
      totalBilledMinor: 0,
      totalSavedMinor: 0,
      realizedRecoveredMinor: 0,
      catCounts: new Map<AuditCategory, number>(),
    }
    fAcc.auditCount += 1
    if (rec.counts.error === 0 && rec.totalHardDisputedMinor === 0) {
      fAcc.cleanBillCount += 1
    }
    fAcc.totalErrors += rec.counts.error
    fAcc.totalBilledMinor += rec.totalBilledMinor
    fAcc.totalSavedMinor += rec.totalHardDisputedMinor
    fAcc.realizedRecoveredMinor += recRealizedMinor
    forwarderAcc.set(fKey, fAcc)

    // Category distribution (global + per-forwarder)
    for (const [cat, count] of Object.entries(rec.categoryCounts)) {
      if (count && count > 0) {
        const key = cat as AuditCategory
        catMap.set(key, (catMap.get(key) ?? 0) + count)
        fAcc.catCounts.set(key, (fAcc.catCounts.get(key) ?? 0) + count)
      }
    }
  }

  const forwarderStats: ForwarderStat[] = [...forwarderAcc.values()]
    .map((f) => {
      const overchargeRatePct =
        f.totalBilledMinor > 0
          ? Number(((f.totalSavedMinor / f.totalBilledMinor) * 100).toFixed(1))
          : 0
      const cleanRatePct =
        f.auditCount > 0 ? Math.round((f.cleanBillCount / f.auditCount) * 100) : 100

      const overchargePenalty = Math.min(60, Math.round(overchargeRatePct * 3))
      const dirtyRatioPenalty = Math.round((1 - f.cleanBillCount / Math.max(1, f.auditCount)) * 25)
      const errorDensityPenalty = Math.min(15, Math.round((f.totalErrors / Math.max(1, f.auditCount)) * 5))
      const integrityScore = Math.max(
        0,
        Math.min(100, 100 - overchargePenalty - dirtyRatioPenalty - errorDensityPenalty),
      )

      const topCategories = [...f.catCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([c]) => c)

      const recoveryRatePct =
        f.totalSavedMinor > 0
          ? Math.min(100, Number(((f.realizedRecoveredMinor / f.totalSavedMinor) * 100).toFixed(1)))
          : null

      return {
        forwarderName: f.forwarderName,
        currency: f.currency,
        auditCount: f.auditCount,
        cleanBillCount: f.cleanBillCount,
        cleanRatePct,
        totalBilledMinor: f.totalBilledMinor,
        totalSavedMinor: f.totalSavedMinor,
        realizedRecoveredMinor: f.realizedRecoveredMinor,
        recoveryRatePct,
        overchargeRatePct,
        integrityScore,
        grade: gradeFromScore(integrityScore),
        topCategories,
      }
    })
    .sort((a, b) => b.totalSavedMinor - a.totalSavedMinor)

  const monthlyTrend = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month))

  return {
    totalAudits: records.length,
    savingsByCurrency: [...ccyMap.values()].sort(
      (a, b) => b.totalHardSavedMinor + b.totalDDSavedMinor - (a.totalHardSavedMinor + a.totalDDSavedMinor),
    ),
    forwarderStats,
    categoryBreakdown: [...catMap.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    monthlyTrend,
  }
}

/**
 * Converts persisted IndexedDB LedgerRecords into lightweight PriorLedgerReference[]
 * consumed by R8 (Cross-Month Duplicate Billing) and R16 (Historical Price-Creep Firewall).
 */
export function ledgerRecordsToPriorRefs(
  records: LedgerRecord[],
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): PriorLedgerReference[] {
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  return records.map((rec) => ({
    recordId: rec.id,
    savedAt: rec.savedAt,
    shipmentRef: rec.shipmentRef,
    forwarderName: rec.forwarderName,
    originPortCode: rec.originPortCode ?? rec.shipment.originPortCode,
    destinationRegion: rec.shipment.destinationRegion,
    transportMode: rec.shipment.transportMode,
    containerSize: rec.shipment.containerSize,
    settlementCurrency: rec.settlementCurrency,
    billedLineKeys: rec.billItems.map((item) => ({
      rawName: item.rawName,
      canonicalId: normalizer.normalize(item.rawName).canonicalId,
      billedSettlementMinor: toMinor(
        item.billedSettlementAmount ?? item.billedAmount,
        rec.settlementCurrency,
      ),
      unitPriceMinor: toMinor(item.unitPrice, item.currency),
      currency: item.currency,
      unit: item.unit,
      quantity: item.quantity,
    })),
  }))
}
