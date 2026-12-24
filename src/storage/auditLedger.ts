import type {
  AuditCategory,
  AuditReport,
  BillLineItem,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import type { CurrencyCode, IncotermCode } from '@/rules/types'

export interface LedgerDDSnapshot {
  currency: CurrencyCode
  billedTotalMinor?: number
  strictTotalMinor: number
  auditedTotalMinor: number
  overchargeMinor: number
  input: DDCalculationInput
}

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

export interface ForwarderStat {
  forwarderName: string
  currency: CurrencyCode
  auditCount: number
  totalBilledMinor: number
  totalSavedMinor: number
  overchargeRatePct: number
}

export interface LedgerAnalytics {
  totalAudits: number
  savingsByCurrency: Array<{
    currency: CurrencyCode
    totalBilledMinor: number
    totalHardSavedMinor: number
    totalDDSavedMinor: number
    auditCount: number
  }>
  forwarderStats: ForwarderStat[]
  categoryBreakdown: Array<{ category: AuditCategory; count: number }>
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
  ddInput?: DDCalculationInput
  ddResult?: DDCalculationResult
}): LedgerRecord {
  const { shipment, billItems, quoteItems, report, ddInput, ddResult } = params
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

/**
 * Computes pure multi-currency-safe ledger analytics:
 * cumulative savings per currency, forwarder overbilling leaderboard, and top discrepancy categories.
 */
export function computeLedgerAnalytics(records: LedgerRecord[]): LedgerAnalytics {
  const ccyMap = new Map<
    CurrencyCode,
    { currency: CurrencyCode; totalBilledMinor: number; totalHardSavedMinor: number; totalDDSavedMinor: number; auditCount: number }
  >()
  const forwarderMap = new Map<string, ForwarderStat>()
  const catMap = new Map<AuditCategory, number>()

  for (const rec of records) {
    // Currency summary (never mix currencies)
    const cEntry = ccyMap.get(rec.settlementCurrency) ?? {
      currency: rec.settlementCurrency,
      totalBilledMinor: 0,
      totalHardSavedMinor: 0,
      totalDDSavedMinor: 0,
      auditCount: 0,
    }
    cEntry.totalBilledMinor += rec.totalBilledMinor
    cEntry.totalHardSavedMinor += rec.totalHardDisputedMinor
    cEntry.auditCount += 1
    ccyMap.set(rec.settlementCurrency, cEntry)

    if (rec.ddSnapshot && rec.ddSnapshot.overchargeMinor > 0) {
      const ddCcy = rec.ddSnapshot.currency
      const ddEntry = ccyMap.get(ddCcy) ?? {
        currency: ddCcy,
        totalBilledMinor: 0,
        totalHardSavedMinor: 0,
        totalDDSavedMinor: 0,
        auditCount: 0,
      }
      ddEntry.totalDDSavedMinor += rec.ddSnapshot.overchargeMinor
      ccyMap.set(ddCcy, ddEntry)
    }

    // Forwarder leaderboard keyed by forwarderName + currency
    const fKey = `${rec.forwarderName}::${rec.settlementCurrency}`
    const fStat = forwarderMap.get(fKey) ?? {
      forwarderName: rec.forwarderName,
      currency: rec.settlementCurrency,
      auditCount: 0,
      totalBilledMinor: 0,
      totalSavedMinor: 0,
      overchargeRatePct: 0,
    }
    fStat.auditCount += 1
    fStat.totalBilledMinor += rec.totalBilledMinor
    fStat.totalSavedMinor += rec.totalHardDisputedMinor
    fStat.overchargeRatePct =
      fStat.totalBilledMinor > 0
        ? Number(((fStat.totalSavedMinor / fStat.totalBilledMinor) * 100).toFixed(1))
        : 0
    forwarderMap.set(fKey, fStat)

    // Category distribution
    for (const [cat, count] of Object.entries(rec.categoryCounts)) {
      if (count && count > 0) {
        const key = cat as AuditCategory
        catMap.set(key, (catMap.get(key) ?? 0) + count)
      }
    }
  }

  return {
    totalAudits: records.length,
    savingsByCurrency: [...ccyMap.values()].sort(
      (a, b) => b.totalHardSavedMinor + b.totalDDSavedMinor - (a.totalHardSavedMinor + a.totalDDSavedMinor),
    ),
    forwarderStats: [...forwarderMap.values()].sort((a, b) => b.totalSavedMinor - a.totalSavedMinor),
    categoryBreakdown: [...catMap.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
  }
}
