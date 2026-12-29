import { useEffect, useMemo, useState } from 'react'
import type { RulesPack } from '@/rules'
import type { BatchShipmentAuditItem } from '@/domain/audit/batchAudit'
import type { FindingDecisionMap } from '@/domain/audit/resolution'
import type { AuditReport, BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import {
  clearLedgerRecords,
  createLedgerRecord,
  deleteLedgerRecord,
  ledgerRecordsToPriorRefs,
  listLedgerRecords,
  restoreLedgerBackup,
  saveLedgerRecord,
  updateLedgerRecordSettlement,
  updateLedgerRecordStatus,
  type LedgerDisputeStatus,
  type LedgerRecord,
} from '@/storage/auditLedger'
import type { Locale } from '../i18n'

interface UseLedgerControllerParams {
  locale: Locale
  activeRulesPack: RulesPack
  shipmentRef?: string
  showToast: (msg: string) => void
}

export function useLedgerController({
  locale,
  activeRulesPack,
  shipmentRef,
  showToast,
}: UseLedgerControllerParams) {
  const [ledgerRecords, setLedgerRecords] = useState<LedgerRecord[]>([])
  const [activeLedgerRecordId, setActiveLedgerRecordId] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)

  useEffect(() => {
    void listLedgerRecords()
      .then(setLedgerRecords)
      .catch(() => setLedgerRecords([]))
  }, [])

  const priorLedgerRefs = useMemo(
    () => ledgerRecordsToPriorRefs(ledgerRecords, activeRulesPack),
    [ledgerRecords, activeRulesPack],
  )

  const singleBillPriorRefs = useMemo(
    () =>
      activeLedgerRecordId
        ? priorLedgerRefs.filter((r) => r.recordId !== activeLedgerRecordId)
        : priorLedgerRefs,
    [priorLedgerRefs, activeLedgerRecordId],
  )

  const r8HasHistoricalMatch = useMemo(() => {
    const ref = (shipmentRef ?? '').trim().toLowerCase()
    if (!ref) return false
    return singleBillPriorRefs.some((r) => r.shipmentRef.trim().toLowerCase() === ref)
  }, [shipmentRef, singleBillPriorRefs])

  const saveCurrentToLedger = async (payload: {
    shipment: ShipmentContext
    billItems: BillLineItem[]
    quoteItems: QuoteBaselineItem[]
    report: AuditReport
    findingDecisions: FindingDecisionMap
    waivedCount: number
    ddInput?: DDCalculationInput
    ddResult?: DDCalculationResult
  }) => {
    const record = createLedgerRecord(payload)
    await saveLedgerRecord(record)
    setActiveLedgerRecordId(record.id)
    const refreshed = await listLedgerRecords()
    setLedgerRecords(refreshed)
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1800)
    showToast(
      locale === 'zh'
        ? `已归档「${record.shipmentRef}」至本地台账`
        : `Saved "${record.shipmentRef}" to local ledger`,
    )
  }

  const archiveSoaToLedger = async (
    shipments: BatchShipmentAuditItem[],
    soaForwarder: string,
  ): Promise<{ added: number; skipped: number }> => {
    const existingRefs = new Set(
      ledgerRecords.map(
        (r) => `${r.shipmentRef.trim().toLowerCase()}::${r.forwarderName.trim().toLowerCase()}`,
      ),
    )
    let added = 0
    let skipped = 0
    for (const s of shipments) {
      const fwd = s.shipment.forwarderName?.trim() || soaForwarder
      const key = `${s.blNo.trim().toLowerCase()}::${fwd.toLowerCase()}`
      if (existingRefs.has(key)) {
        skipped += 1
        continue
      }
      const rec = createLedgerRecord({
        shipment: { ...s.shipment, shipmentRef: s.blNo, forwarderName: fwd },
        billItems: s.billItems,
        quoteItems: [],
        report: s.report,
      })
      await saveLedgerRecord(rec)
      existingRefs.add(key)
      added += 1
    }
    const refreshed = await listLedgerRecords()
    setLedgerRecords(refreshed)
    return { added, skipped }
  }

  const handleDeleteRecord = async (id: string) => {
    await deleteLedgerRecord(id)
    setLedgerRecords(await listLedgerRecords())
  }

  const handleUpdateLedgerStatus = async (id: string, status: LedgerDisputeStatus) => {
    const refreshed = await updateLedgerRecordStatus(id, status)
    setLedgerRecords(refreshed)
  }

  const handleUpdateLedgerSettlement = async (
    id: string,
    patch: {
      disputeStatus?: LedgerDisputeStatus
      actualRecoveredMinor?: number | null
      creditNoteRef?: string | null
      settledAt?: string | null
    },
  ) => {
    const refreshed = await updateLedgerRecordSettlement(id, patch)
    setLedgerRecords(refreshed)
  }

  const handleClearLedger = async () => {
    await clearLedgerRecords()
    setLedgerRecords([])
  }

  const handleRestoreLedger = async (records: LedgerRecord[], mode: 'merge' | 'replace') => {
    const refreshed = await restoreLedgerBackup(records, mode)
    setLedgerRecords(refreshed)
  }

  return {
    ledgerRecords,
    setLedgerRecords,
    activeLedgerRecordId,
    setActiveLedgerRecordId,
    justSaved,
    priorLedgerRefs,
    singleBillPriorRefs,
    r8HasHistoricalMatch,
    saveCurrentToLedger,
    archiveSoaToLedger,
    handleDeleteRecord,
    handleUpdateLedgerStatus,
    handleUpdateLedgerSettlement,
    handleClearLedger,
    handleRestoreLedger,
  }
}
