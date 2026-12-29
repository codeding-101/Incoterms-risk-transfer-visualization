import { useEffect, useMemo, useState } from 'react'
import type { RulesPack } from '@/rules'
import {
  runFreightAudit,
  type AuditFinding,
  type BillLineItem,
  type CustomPolicyRule,
  type QuoteBaselineItem,
  type ShipmentContext,
} from '@/domain/audit/auditPipeline'
import type { PriorLedgerReference } from '@/domain/audit/types'
import { applyAllQuickFixes, applyQuickFix } from '@/domain/audit/quickFix'
import {
  applyFindingDecisions,
  type FindingDecision,
  type FindingDecisionMap,
} from '@/domain/audit/resolution'
import type { AuditRuleConfig } from '@/domain/audit/ruleConfig'
import type { BatchShipmentAuditItem } from '@/domain/audit/batchAudit'
import type { ExtractedDebitNoteMetadata } from '@/importers/debitNoteMetadata'
import type { ParsedChargeDraft } from '@/importers/textParser'
import type { LedgerRecord } from '@/storage/auditLedger'
import {
  clearWorkspaceDraft,
  loadWorkspaceDraft,
  saveWorkspaceDraft,
  type WorkspaceDraftSnapshot,
} from '@/storage/workspaceDraft'
import {
  BLANK_SHIPMENT_CONTEXT,
  DEFAULT_SINGLE_BILL_DEMO,
  type DemoScenarioSummary,
} from '@/demos/defaultScenario'
import type { DDSingleBillSyncPayload } from '../components/dd/DDWorkbench'
import type { RevisionBaselineSnapshot } from '../components/RevisionDiffPanel'
import type { WorkspaceView } from '../components/TopBar'
import type { Locale } from '../i18n'
import { useSecondaryWorkspaces } from './useSecondaryWorkspaces'

function mapDraftsToBills(drafts: ParsedChargeDraft[], prefix = 'bill'): BillLineItem[] {
  const now = Date.now()
  return drafts.map((d, i) => ({
    id: `${prefix}-${now}-${i + 1}`,
    rawName: d.rawName,
    currency: d.currency,
    unitPrice: d.unitPrice,
    quantity: d.quantity,
    unit: d.unit,
    billedAmount: d.billedAmount,
    billedFxRate: d.billedFxRate,
  }))
}

function mapDraftsToQuotes(drafts: ParsedChargeDraft[]): QuoteBaselineItem[] {
  const now = Date.now()
  return drafts.map((d, i) => ({
    id: `quote-${now}-${i + 1}`,
    rawName: d.rawName,
    currency: d.currency,
    unitPrice: d.unitPrice,
    quantity: d.quantity,
    unit: d.unit,
  }))
}

interface UseAuditSessionParams {
  locale: Locale
  activeView: WorkspaceView
  exportModalOpen: boolean
  activeRulesPack: RulesPack
  customPolicies: CustomPolicyRule[]
  ruleConfig: AuditRuleConfig
  singleBillPriorRefs: PriorLedgerReference[]
  onSyncFxThresholdFromShipment: (bps: number) => void
  onSetActiveLedgerRecordId: (id: string | null) => void
  onSwitchView: (view: WorkspaceView) => void
  showToast: (msg: string) => void
}

export function useAuditSession({
  locale,
  activeView,
  exportModalOpen,
  activeRulesPack,
  customPolicies,
  ruleConfig,
  singleBillPriorRefs,
  onSyncFxThresholdFromShipment,
  onSetActiveLedgerRecordId,
  onSwitchView,
  showToast,
}: UseAuditSessionParams) {
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(
    DEFAULT_SINGLE_BILL_DEMO.id,
  )
  const [shipment, setShipment] = useState<ShipmentContext>(DEFAULT_SINGLE_BILL_DEMO.shipment)
  const [billItems, setBillItems] = useState<BillLineItem[]>(DEFAULT_SINGLE_BILL_DEMO.billItems)
  const [quoteItems, setQuoteItems] = useState<QuoteBaselineItem[]>(
    DEFAULT_SINGLE_BILL_DEMO.quoteItems,
  )
  const [hasLinkedDD, setHasLinkedDD] = useState<boolean>(false)
  const [editorTab, setEditorTab] = useState<'bill' | 'quote' | 'diff'>('bill')
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null)
  const [findingDecisions, setFindingDecisions] = useState<FindingDecisionMap>({})
  const [revisionBaseline, setRevisionBaseline] = useState<RevisionBaselineSnapshot | null>(null)
  const [quickFixUndoBillItems, setQuickFixUndoBillItems] = useState<BillLineItem[] | null>(null)
  const [bypassSingleBillR8, setBypassSingleBillR8] = useState(true)
  const [pendingDraft, setPendingDraft] = useState<WorkspaceDraftSnapshot | null>(null)

  useEffect(() => {
    setPendingDraft(loadWorkspaceDraft())
  }, [])

  // Auto-save custom / imported bills locally (debounced) so accidental refresh never loses work
  useEffect(() => {
    if (activeScenarioId !== null || billItems.length === 0) return
    const timer = window.setTimeout(() => {
      saveWorkspaceDraft({ shipment, billItems, quoteItems, findingDecisions })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [activeScenarioId, shipment, billItems, quoteItems, findingDecisions])

  const handleRestoreDraft = () => {
    if (!pendingDraft) return
    setActiveScenarioId(null)
    onSetActiveLedgerRecordId(null)
    setBypassSingleBillR8(false)
    setShipment({
      ...pendingDraft.shipment,
      benchmarkFxRates: { ...pendingDraft.shipment.benchmarkFxRates },
    })
    setBillItems(pendingDraft.billItems.map((b) => ({ ...b })))
    setQuoteItems(pendingDraft.quoteItems.map((q) => ({ ...q })))
    setFindingDecisions({ ...pendingDraft.findingDecisions })
    setPendingDraft(null)
    setSelectedLineId(null)
    setEditorTab('bill')
    showToast(
      locale === 'zh'
        ? `已恢复本机草稿（${pendingDraft.billItems.length} 项明细）`
        : `Restored local draft (${pendingDraft.billItems.length} line(s))`,
    )
  }

  const handleDiscardDraft = () => {
    clearWorkspaceDraft()
    setPendingDraft(null)
  }

  const secondary = useSecondaryWorkspaces({
    activeView,
    exportModalOpen,
    hasLinkedDD,
    fallbackForwarderName: shipment.forwarderName,
  })

  const rawReport = useMemo(
    () =>
      runFreightAudit(
        {
          shipment,
          billItems,
          quoteItems,
          priorLedgerRefs: bypassSingleBillR8 ? [] : singleBillPriorRefs,
          customPolicies,
          ruleConfig,
        },
        { rulesPack: activeRulesPack },
      ),
    [
      shipment,
      billItems,
      quoteItems,
      bypassSingleBillR8,
      singleBillPriorRefs,
      customPolicies,
      ruleConfig,
      activeRulesPack,
    ],
  )

  const resolvedAudit = useMemo(
    () => applyFindingDecisions(rawReport, findingDecisions),
    [rawReport, findingDecisions],
  )
  const report = resolvedAudit.effectiveReport

  const handleShipmentChange = (next: ShipmentContext) => {
    if (next.settlementCurrency !== shipment.settlementCurrency) {
      setBillItems((prev) =>
        prev.map((item) => ({
          ...item,
          billedSettlementAmount: undefined,
          billedFxRate: item.currency === next.settlementCurrency ? undefined : item.billedFxRate,
        })),
      )
    }
    if (
      next.fxMarkupThresholdBps !== undefined &&
      next.fxMarkupThresholdBps !== shipment.fxMarkupThresholdBps
    ) {
      onSyncFxThresholdFromShipment(next.fxMarkupThresholdBps)
    }
    setShipment(next)
  }

  const handleUpdateFindingDecision = (findingId: string, decision: FindingDecision) => {
    setFindingDecisions((prev) => {
      if (decision.status === 'dispute' && !decision.note?.trim()) {
        const next = { ...prev }
        delete next[findingId]
        return next
      }
      return {
        ...prev,
        [findingId]: { ...decision, decidedAt: new Date().toISOString().slice(0, 10) },
      }
    })
  }

  const handleLockCurrentAsRevisionBaseline = () => {
    setRevisionBaseline({
      label: `${shipment.shipmentRef || 'Current v1'} · ${new Date().toISOString().slice(0, 10)}`,
      capturedAt: new Date().toISOString(),
      items: billItems.map((b) => ({ ...b })),
      report: rawReport,
    })
    showToast(
      locale === 'zh'
        ? '已锁定当前账单为初版 v1，现在可导入或修改更正版 v2 进行逐项防回潮比对'
        : 'Locked current invoice as v1 baseline — import or edit v2 to inspect diff',
    )
  }

  const handleSelectLedgerAsRevisionBaseline = (rec: LedgerRecord) => {
    const baseReport = runFreightAudit(
      {
        shipment: rec.shipment,
        billItems: rec.billItems,
        quoteItems: rec.quoteItems,
        customPolicies,
      },
      { rulesPack: activeRulesPack },
    )
    setRevisionBaseline({
      label: `${rec.shipmentRef} · ${rec.savedAt.slice(0, 10)} (台账)`,
      capturedAt: rec.savedAt,
      items: rec.billItems.map((b) => ({ ...b })),
      report: baseReport,
    })
  }

  const handleLoadDemoBaitAndSwitch = () => {
    void import('@/domain/audit/revisionDiff').then(({ buildSampleBaitAndSwitchV2 }) => {
      setRevisionBaseline({
        label: `${shipment.shipmentRef || 'Demo v1'} · 初版账单`,
        capturedAt: new Date().toISOString(),
        items: billItems.map((b) => ({ ...b })),
        report: rawReport,
      })
      setQuickFixUndoBillItems(billItems.map((b) => ({ ...b })))
      setBillItems(buildSampleBaitAndSwitchV2(billItems))
      setEditorTab('diff')
      showToast(
        locale === 'zh'
          ? '已生成货代更正版 v2 演示样本（含暗涨汇率与新增操作费）'
          : 'Generated sample bait-and-switch revised v2 invoice for diff audit',
      )
    })
  }

  const applyLoadedScenario = (scenario: {
    id: string
    shipment: ShipmentContext
    billItems: BillLineItem[]
    quoteItems: QuoteBaselineItem[]
    ddSample?: NonNullable<typeof secondary.ddInput>
  }) => {
    setActiveScenarioId(scenario.id)
    onSetActiveLedgerRecordId(null)
    setBypassSingleBillR8(true)
    setShipment({ ...scenario.shipment, benchmarkFxRates: { ...scenario.shipment.benchmarkFxRates } })
    setBillItems(scenario.billItems.map((b) => ({ ...b })))
    setQuoteItems(scenario.quoteItems.map((q) => ({ ...q })))
    if (scenario.ddSample) {
      setHasLinkedDD(true)
      secondary.setDdInput({
        ...scenario.ddSample,
        holidays: scenario.ddSample.holidays ? [...scenario.ddSample.holidays] : [],
        disputedDays: scenario.ddSample.disputedDays
          ? scenario.ddSample.disputedDays.map((d) => ({ ...d }))
          : [],
      })
      secondary.setDdTemplateId('USLAX_IMPORT_40HQ_SEPARATE')
    } else {
      setHasLinkedDD(false)
    }
    setSelectedLineId(null)
    setFindingDecisions({})
    setRevisionBaseline(null)
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
  }

  const handleSelectScenario = (summary: DemoScenarioSummary) => {
    if (summary.id === DEFAULT_SINGLE_BILL_DEMO.id) {
      applyLoadedScenario(DEFAULT_SINGLE_BILL_DEMO)
      return
    }
    void import('@/demos/scenarios').then(({ DEMO_SCENARIOS }) => {
      const full = DEMO_SCENARIOS.find((s) => s.id === summary.id)
      if (full) applyLoadedScenario(full)
    })
  }

  const handleChangeBillItems = (next: BillLineItem[]) => {
    if (activeScenarioId !== null) setActiveScenarioId(null)
    setBillItems(next)
  }

  const handleChangeQuoteItems = (next: QuoteBaselineItem[]) => {
    if (activeScenarioId !== null) setActiveScenarioId(null)
    setQuoteItems(next)
  }

  const handleResetBlank = () => {
    setActiveScenarioId(null)
    onSetActiveLedgerRecordId(null)
    setBypassSingleBillR8(false)
    setFindingDecisions({})
    setRevisionBaseline(null)
    setShipment({
      ...BLANK_SHIPMENT_CONTEXT,
      benchmarkFxRates: { ...BLANK_SHIPMENT_CONTEXT.benchmarkFxRates },
    })
    setBillItems([])
    setQuoteItems([])
    setHasLinkedDD(false)
    setSelectedLineId(null)
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
  }

  const handleApplyQuickFix = (finding: AuditFinding) => {
    setQuickFixUndoBillItems(billItems.map((b) => ({ ...b })))
    setBillItems((prev) => applyQuickFix(finding, shipment, prev))
    showToast(
      locale === 'zh'
        ? '已应用试算修正（随时可点「撤回修正」还原）'
        : 'Applied quick fix (click Undo Fix anytime to revert)',
    )
  }

  const handleApplyAllQuickFixes = () => {
    const res = applyAllQuickFixes(report.findings, shipment, billItems)
    if (res.appliedCount === 0) return
    setQuickFixUndoBillItems(billItems.map((b) => ({ ...b })))
    setBillItems(res.items)
    showToast(
      locale === 'zh'
        ? `已一键批量修正 ${res.appliedCount} 项确定性异常（可点「撤回修正」还原）`
        : `Auto-fixed ${res.appliedCount} deterministic issue(s) (Undo anytime)`,
    )
  }

  const handleUndoQuickFix = () => {
    if (!quickFixUndoBillItems) return
    setBillItems(quickFixUndoBillItems)
    setQuickFixUndoBillItems(null)
    showToast(locale === 'zh' ? '已撤回上次试算修正' : 'Reverted last quick fix')
  }

  const applyPasteDrafts = (
    target: 'bill' | 'quote',
    drafts: ParsedChargeDraft[],
    mode: 'replace' | 'append',
  ) => {
    if (target === 'bill') {
      const next = mapDraftsToBills(drafts)
      setBillItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    } else {
      const next = mapDraftsToQuotes(drafts)
      setQuoteItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    }
  }

  const applyAiDrafts = (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => {
    const next = mapDraftsToBills(drafts, 'ai-bill')
    setBillItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    onSwitchView('audit')
    setEditorTab('bill')
  }

  const applyFileImport = (
    target: 'bill' | 'quote' | 'soa',
    importedBills: BillLineItem[],
    importedQuotes: QuoteBaselineItem[],
    mode: 'replace' | 'append',
    detectedMeta?: ExtractedDebitNoteMetadata,
  ) => {
    if (target === 'soa') {
      secondary.applySoaImport(importedBills, mode, detectedMeta)
      return
    }
    if (target === 'bill') {
      setBillItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
      setQuickFixUndoBillItems(null)
      setFindingDecisions({})
      setBypassSingleBillR8(false)
      if (detectedMeta) {
        setActiveScenarioId(null)
        setShipment((prev) => ({
          ...prev,
          ...(detectedMeta.shipmentRef ? { shipmentRef: detectedMeta.shipmentRef } : {}),
          ...(detectedMeta.forwarderName ? { forwarderName: detectedMeta.forwarderName } : {}),
          ...(detectedMeta.incoterm ? { incoterm: detectedMeta.incoterm } : {}),
          ...(detectedMeta.transportMode ? { transportMode: detectedMeta.transportMode } : {}),
          ...(detectedMeta.containerSize ? { containerSize: detectedMeta.containerSize } : {}),
          ...(detectedMeta.containerCount ? { containerCount: detectedMeta.containerCount } : {}),
          ...(detectedMeta.originPortCode ? { originPortCode: detectedMeta.originPortCode } : {}),
          ...(detectedMeta.destinationRegion
            ? { destinationRegion: detectedMeta.destinationRegion }
            : {}),
          ...(detectedMeta.volumeCbm !== undefined ? { volumeCbm: detectedMeta.volumeCbm } : {}),
          ...(detectedMeta.actualGrossWeightKg !== undefined
            ? { actualGrossWeightKg: detectedMeta.actualGrossWeightKg }
            : {}),
        }))
      }
      return
    }
    setQuoteItems((prev) => (mode === 'replace' ? importedQuotes : [...prev, ...importedQuotes]))
  }

  const handleSyncDDToSingleBill = (payload: DDSingleBillSyncPayload) => {
    const rawName = 'Demurrage & Detention (D&D 滞港滞箱费)'
    const syncedBill: BillLineItem = {
      id: 'dd-sync-bill',
      rawName,
      currency: payload.currency,
      unitPrice: payload.invoicedMajor,
      quantity: 1,
      unit: 'per_bl',
      billedAmount: payload.invoicedMajor,
      notes: payload.note,
    }
    setBillItems((prev) => [...prev.filter((item) => item.id !== 'dd-sync-bill'), syncedBill])
    setQuoteItems((prev) => {
      if (prev.length === 0) return prev
      const syncedQuote: QuoteBaselineItem = {
        id: 'dd-sync-quote',
        rawName,
        currency: payload.currency,
        unitPrice: payload.auditedMajor,
        quantity: 1,
        unit: 'per_bl',
      }
      return [...prev.filter((item) => item.id !== 'dd-sync-quote'), syncedQuote]
    })
    setHasLinkedDD(true)
    setSelectedLineId('dd-sync-bill')
    setEditorTab('bill')
    onSwitchView('audit')
    showToast(
      locale === 'zh'
        ? `已将 D&D 账单（${payload.currency} ${payload.invoicedMajor.toFixed(2)}，核定 ${payload.auditedMajor.toFixed(2)}）同步至单票审计台`
        : `Synced D&D (${payload.currency} ${payload.invoicedMajor.toFixed(2)}, audited ${payload.auditedMajor.toFixed(2)}) into Single-Bill Audit`,
    )
  }

  const handleDrillIntoSoaShipment = (item: BatchShipmentAuditItem) => {
    setActiveScenarioId(null)
    onSetActiveLedgerRecordId(null)
    setShipment({ ...item.shipment, benchmarkFxRates: { ...item.shipment.benchmarkFxRates } })
    setBillItems(item.billItems.map((b) => ({ ...b })))
    setQuoteItems([])
    setHasLinkedDD(false)
    setSelectedLineId(null)
    setFindingDecisions({})
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
    onSwitchView('audit')
  }

  const handleLockWinnerAsBaseline = (
    forwarderName: string,
    lockedItems: QuoteBaselineItem[],
    rfqShipment: ShipmentContext,
  ) => {
    setActiveScenarioId(null)
    onSetActiveLedgerRecordId(null)
    setShipment({
      ...rfqShipment,
      forwarderName,
      benchmarkFxRates: { ...rfqShipment.benchmarkFxRates },
    })
    setQuoteItems(lockedItems.map((q) => ({ ...q })))
    setSelectedLineId(null)
    setEditorTab('quote')
    onSwitchView('audit')
  }

  const handleLocateLine = (lineItemId: string) => {
    setEditorTab('bill')
    setSelectedLineId(lineItemId)
    document.getElementById(`bill-row-${lineItemId}`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    })
  }

  const handleReopenRecord = (record: LedgerRecord) => {
    setActiveScenarioId(null)
    onSetActiveLedgerRecordId(record.id)
    setShipment({ ...record.shipment, benchmarkFxRates: { ...record.shipment.benchmarkFxRates } })
    setBillItems(record.billItems.map((b) => ({ ...b })))
    setQuoteItems(record.quoteItems.map((q) => ({ ...q })))
    if (record.ddSnapshot) {
      setHasLinkedDD(true)
      secondary.setDdInput({
        ...record.ddSnapshot.input,
        holidays: record.ddSnapshot.input.holidays ? [...record.ddSnapshot.input.holidays] : [],
        disputedDays: record.ddSnapshot.input.disputedDays
          ? record.ddSnapshot.input.disputedDays.map((d) => ({ ...d }))
          : [],
      })
      secondary.setDdTemplateId(null)
    } else {
      setHasLinkedDD(false)
    }
    setSelectedLineId(null)
    setFindingDecisions(record.findingDecisions ? { ...record.findingDecisions } : {})
    setEditorTab('bill')
    onSwitchView('audit')
  }

  return {
    ...secondary,
    activeScenarioId,
    shipment,
    setShipment,
    billItems,
    setBillItems,
    quoteItems,
    setQuoteItems,
    hasLinkedDD,
    setHasLinkedDD,
    editorTab,
    setEditorTab,
    selectedLineId,
    setSelectedLineId,
    findingDecisions,
    setFindingDecisions,
    revisionBaseline,
    setRevisionBaseline,
    quickFixUndoBillItems,
    bypassSingleBillR8,
    setBypassSingleBillR8,
    rawReport,
    resolvedAudit,
    report,
    handleShipmentChange,
    handleUpdateFindingDecision,
    handleLockCurrentAsRevisionBaseline,
    handleSelectLedgerAsRevisionBaseline,
    handleLoadDemoBaitAndSwitch,
    handleSelectScenario,
    handleResetBlank,
    handleApplyQuickFix,
    handleApplyAllQuickFixes,
    handleUndoQuickFix,
    applyPasteDrafts,
    applyAiDrafts,
    applyFileImport,
    handleSyncDDToSingleBill,
    handleDrillIntoSoaShipment,
    handleLockWinnerAsBaseline,
    handleLocateLine,
    handleReopenRecord,
    pendingDraft,
    handleRestoreDraft,
    handleDiscardDraft,
    handleChangeBillItems,
    handleChangeQuoteItems,
    clearSavedDraft: () => {
      clearWorkspaceDraft()
      setPendingDraft(null)
    },
  }
}
