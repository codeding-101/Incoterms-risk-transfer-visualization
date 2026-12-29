import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import {
  loadCustomRulesPackOverrides,
  saveCustomRulesPackOverrides,
  type RulePackKind,
} from '@/rules/rulePackValidator'
import {
  runFreightAudit,
  type AuditFinding,
  type BillLineItem,
  type CustomPolicyRule,
  type QuoteBaselineItem,
  type ShipmentContext,
} from '@/domain/audit/auditPipeline'
import {
  countCustomizedThresholds,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'
import {
  learnChargeAlias,
  mergeTaxonomyWithDefaults,
  removeLearnedAlias,
} from '@/domain/normalizer/aliasLearner'
import { applyAllQuickFixes, applyQuickFix } from '@/domain/audit/quickFix'
import {
  applyFindingDecisions,
  type FindingDecision,
  type FindingDecisionMap,
} from '@/domain/audit/resolution'
import { buildSampleBaitAndSwitchV2 } from '@/domain/audit/revisionDiff'
import type { BatchShipmentAuditItem } from '@/domain/audit/batchAudit'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { BLANK_SHIPMENT_CONTEXT, DEMO_SCENARIOS, type DemoScenario } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'
import type { ForwarderQuoteOffer } from '@/domain/quote/quoteComparator'
import { draftsToBillItems, draftsToQuoteItems, type ParsedChargeDraft } from '@/importers/textParser'
import type { ExtractedDebitNoteMetadata } from '@/importers/debitNoteMetadata'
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
import {
  decodeRuleShareHash,
  SHARE_HASH_PREFIX,
  type DecodedRuleShareResult,
} from '@/storage/shareLink'
import {
  DEFAULT_CONTRACT_RATE_CARDS,
  deleteContractRateCard,
  loadContractRateCards,
  saveContractRateCards,
  upsertContractRateCard,
} from '@/storage/contractRateCards'
import {
  DEFAULT_CUSTOM_POLICY_PRESETS,
  deleteCustomPolicy,
  loadCustomPolicies,
  saveCustomPolicies,
  toggleCustomPolicy,
  upsertCustomPolicy,
} from '@/storage/customPolicies'
import {
  loadAuditRuleConfig,
  resetAuditRuleConfig,
  saveAuditRuleConfig,
  toggleRuleEnabledInConfig,
  updateRuleThresholdInConfig,
} from '@/storage/ruleConfig'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import type { WorkspaceRestoreSummary } from '@/storage/workspaceBackup'
import type { DDSingleBillSyncPayload } from './ui/components/dd/DDWorkbench'
import { TopBar, type WorkspaceView } from './ui/components/TopBar'
import { DemoBar } from './ui/components/DemoBar'
import { KpiSummaryStrip } from './ui/components/KpiSummaryStrip'
import { ShipmentContextPanel } from './ui/components/ShipmentContextPanel'
import { BillEditorTable } from './ui/components/BillEditorTable'
import type { RevisionBaselineSnapshot } from './ui/components/RevisionDiffPanel'
import { FindingsInspector } from './ui/components/FindingsInspector'
import { TextPasteModal } from './ui/components/TextPasteModal'
import type { Locale } from './ui/i18n'

const FileImportModal = lazy(() =>
  import('./ui/components/FileImportModal').then((m) => ({ default: m.FileImportModal })),
)
const DisputeExportModal = lazy(() =>
  import('./ui/components/DisputeExportModal').then((m) => ({ default: m.DisputeExportModal })),
)
const SettingsAndExtensionsModal = lazy(() =>
  import('./ui/components/SettingsAndExtensionsModal').then((m) => ({
    default: m.SettingsAndExtensionsModal,
  })),
)
const AuditReferenceModal = lazy(() =>
  import('./ui/components/AuditReferenceModal').then((m) => ({
    default: m.AuditReferenceModal,
  })),
)
const DDWorkbench = lazy(() =>
  import('./ui/components/dd/DDWorkbench').then((m) => ({ default: m.DDWorkbench })),
)
const LedgerView = lazy(() =>
  import('./ui/components/ledger/LedgerView').then((m) => ({ default: m.LedgerView })),
)
const SoaBatchView = lazy(() =>
  import('./ui/components/soa/SoaBatchView').then((m) => ({ default: m.SoaBatchView })),
)
const QuoteCompareView = lazy(() =>
  import('./ui/components/quote/QuoteCompareView').then((m) => ({ default: m.QuoteCompareView })),
)

const DEFAULT_DEMO = DEMO_SCENARIOS[1]! // CIF Ningbo 3x40HQ showcasing all rules + quote baseline

export function App() {
  const [locale, setLocale] = useState<Locale>('zh')
  const [activeView, setActiveView] = useState<WorkspaceView>('audit')
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(DEFAULT_DEMO.id)
  const [shipment, setShipment] = useState<ShipmentContext>(DEFAULT_DEMO.shipment)
  const [billItems, setBillItems] = useState<BillLineItem[]>(DEFAULT_DEMO.billItems)
  const [quoteItems, setQuoteItems] = useState<QuoteBaselineItem[]>(DEFAULT_DEMO.quoteItems)
  const [hasLinkedDD, setHasLinkedDD] = useState<boolean>(Boolean(DEFAULT_DEMO.ddSample))
  const [ddInput, setDdInput] = useState<DDCalculationInput>(() => getDefaultDDInput())
  const [ddTemplateId, setDdTemplateId] = useState<string | null>('USLAX_IMPORT_40HQ_SEPARATE')

  // Monthly SOA batch state
  const [soaForwarder, setSoaForwarder] = useState<string>(MONTHLY_SOA_DEMO.forwarderName)
  const [soaDefaultShipment, setSoaDefaultShipment] = useState<ShipmentContext>(
    MONTHLY_SOA_DEMO.defaultShipment,
  )
  const [soaOverrides, setSoaOverrides] = useState<Record<string, Partial<ShipmentContext>>>(
    MONTHLY_SOA_DEMO.perBlOverrides,
  )
  const [soaItems, setSoaItems] = useState<BillLineItem[]>(MONTHLY_SOA_DEMO.billItems)

  // Quote Comparator PK state
  const [compareShipment, setCompareShipment] = useState<ShipmentContext>(QUOTE_COMPARE_DEMO.shipment)
  const [compareOffers, setCompareOffers] = useState<ForwarderQuoteOffer[]>(QUOTE_COMPARE_DEMO.offers)

  const [customRuleOverrides, setCustomRuleOverrides] = useState<Partial<RulesPack>>(() =>
    loadCustomRulesPackOverrides(),
  )
  const [contractRateCards, setContractRateCards] = useState<ContractRateCard[]>(() =>
    loadContractRateCards(),
  )
  const [customPolicies, setCustomPolicies] = useState<CustomPolicyRule[]>(() =>
    loadCustomPolicies(),
  )
  const [ruleConfig, setRuleConfig] = useState<AuditRuleConfig>(() => loadAuditRuleConfig())
  const customThresholdCount = useMemo(
    () => countCustomizedThresholds(ruleConfig),
    [ruleConfig],
  )
  const activePolicyCount = useMemo(
    () => customPolicies.filter((p) => p.enabled).length,
    [customPolicies],
  )
  const activeRulesPack = useMemo<RulesPack>(
    () => ({
      ...DEFAULT_RULES_PACK,
      ...customRuleOverrides,
      taxonomy: customRuleOverrides.taxonomy
        ? mergeTaxonomyWithDefaults(customRuleOverrides.taxonomy, DEFAULT_RULES_PACK.taxonomy)
        : DEFAULT_RULES_PACK.taxonomy,
    }),
    [customRuleOverrides],
  )

  const [editorTab, setEditorTab] = useState<'bill' | 'quote' | 'diff'>('bill')
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null)
  const [findingDecisions, setFindingDecisions] = useState<FindingDecisionMap>({})
  const [revisionBaseline, setRevisionBaseline] = useState<RevisionBaselineSnapshot | null>(null)
  const [quickFixUndoBillItems, setQuickFixUndoBillItems] = useState<BillLineItem[] | null>(null)
  const [pasteTarget, setPasteTarget] = useState<'bill' | 'quote' | null>(null)
  const [fileImportTarget, setFileImportTarget] = useState<'bill' | 'quote' | 'soa' | null>(null)
  const [droppedImportFile, setDroppedImportFile] = useState<File | null>(null)
  const [globalFileDragging, setGlobalFileDragging] = useState(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false)
  const [referenceModalOpen, setReferenceModalOpen] = useState(false)
  const [extensionsInitialTab, setExtensionsInitialTab] = useState<
    'engine' | 'rules' | 'contracts' | 'policies' | 'ai'
  >('engine')
  const [bypassSingleBillR8, setBypassSingleBillR8] = useState(true)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMsg(msg)
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev))
    }, 2600)
  }

  const [ledgerRecords, setLedgerRecords] = useState<LedgerRecord[]>([])
  const [activeLedgerRecordId, setActiveLedgerRecordId] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const [pendingSharedRules, setPendingSharedRules] = useState<DecodedRuleShareResult | null>(null)

  useEffect(() => {
    void listLedgerRecords()
      .then(setLedgerRecords)
      .catch(() => setLedgerRecords([]))
  }, [])

  // Zero-server team rule pack share link listener (#fl-rules=...)
  useEffect(() => {
    const inspectHash = () => {
      const hash = window.location.hash
      if (!hash.startsWith(SHARE_HASH_PREFIX)) return
      void decodeRuleShareHash(hash, DEFAULT_RULES_PACK).then((res) => {
        if (res) setPendingSharedRules(res)
      })
    }
    inspectHash()
    window.addEventListener('hashchange', inspectHash)
    return () => window.removeEventListener('hashchange', inspectHash)
  }, [])

  // Power-user keyboard shortcuts (Alt+1..5 switch workspace tabs, ? opens guide, Esc closes open modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pasteTarget) setPasteTarget(null)
        else if (fileImportTarget) {
          setFileImportTarget(null)
          setDroppedImportFile(null)
        } else if (exportModalOpen) setExportModalOpen(false)
        else if (extensionsModalOpen) setExtensionsModalOpen(false)
        else if (referenceModalOpen) setReferenceModalOpen(false)
        return
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          e.preventDefault()
          setReferenceModalOpen((v) => !v)
          return
        }
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const viewByDigit: Record<string, WorkspaceView> = {
          '1': 'audit',
          '2': 'soa',
          '3': 'compare',
          '4': 'dd',
          '5': 'ledger',
        }
        const nextView = viewByDigit[e.key]
        if (nextView) {
          e.preventDefault()
          setActiveView(nextView)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pasteTarget, fileImportTarget, exportModalOpen, extensionsModalOpen, referenceModalOpen])

  // Global anywhere drag-and-drop for Excel / CSV / TSV / PDF Debit Notes
  useEffect(() => {
    let dragDepth = 0
    const isFileDrag = (e: DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'))

    const onDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e) || fileImportTarget) return
      e.preventDefault()
      dragDepth += 1
      setGlobalFileDragging(true)
    }
    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e) || fileImportTarget) return
      e.preventDefault()
    }
    const onDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e) || fileImportTarget) return
      dragDepth = Math.max(0, dragDepth - 1)
      if (dragDepth === 0) setGlobalFileDragging(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!isFileDrag(e) || fileImportTarget) return
      e.preventDefault()
      dragDepth = 0
      setGlobalFileDragging(false)
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      if (!/\.(?:xlsx|csv|tsv|pdf)$/i.test(file.name)) return
      setDroppedImportFile(file)
      setFileImportTarget(activeView === 'soa' ? 'soa' : 'bill')
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [activeView, fileImportTarget])

  const clearShareHash = () => {
    setPendingSharedRules(null)
    if (window.location.hash.startsWith(SHARE_HASH_PREFIX)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    }
  }

  const handleApplySharedRules = () => {
    if (!pendingSharedRules?.valid) return
    if (pendingSharedRules.includedKinds.length > 0) {
      setCustomRuleOverrides((prev) => {
        const next = { ...prev, ...pendingSharedRules.validOverrides }
        saveCustomRulesPackOverrides(next)
        return next
      })
    }
    if (pendingSharedRules.validRateCards.length > 0) {
      setContractRateCards((prev) => {
        let merged = [...prev]
        for (const card of pendingSharedRules.validRateCards) {
          merged = upsertContractRateCard(merged, card)
        }
        return merged
      })
    }
    if (pendingSharedRules.validCustomPolicies.length > 0) {
      setCustomPolicies((prev) => {
        let merged = [...prev]
        for (const pol of pendingSharedRules.validCustomPolicies) {
          merged = upsertCustomPolicy(merged, pol)
        }
        return merged
      })
    }
    if (pendingSharedRules.validRuleConfig) {
      const saved = saveAuditRuleConfig(pendingSharedRules.validRuleConfig)
      setRuleConfig(saved)
      if (saved.thresholds.fxMarkupThresholdBps !== undefined) {
        setShipment((prev) => ({
          ...prev,
          fxMarkupThresholdBps: saved.thresholds.fxMarkupThresholdBps,
        }))
      }
    }
    clearShareHash()
  }

  const handleLearnChargeAlias = (canonicalId: string, rawAlias: string) => {
    const res = learnChargeAlias(activeRulesPack.taxonomy, canonicalId, rawAlias)
    if (!res.added) return
    handleApplyRuleOverride('taxonomy', res.taxonomy)
    const targetEntry = res.taxonomy.charges.find((c) => c.id === canonicalId)
    showToast(
      locale === 'zh'
        ? `已永久归类学习：「${res.normalizedAlias}」→ ${targetEntry?.nameZh ?? canonicalId}，R1–R20 已即时重算`
        : `Learned alias "${res.normalizedAlias}" → ${targetEntry?.nameEn ?? canonicalId}; R1–R20 re-evaluated`,
    )
  }

  const handleRemoveLearnedAlias = (canonicalId: string, alias: string) => {
    const res = removeLearnedAlias(
      activeRulesPack.taxonomy,
      DEFAULT_RULES_PACK.taxonomy,
      canonicalId,
      alias,
    )
    if (!res.removed) return
    handleApplyRuleOverride('taxonomy', res.taxonomy)
  }

  const handleToggleRuleEnabled = (ruleId: string) => {
    setRuleConfig((prev) => toggleRuleEnabledInConfig(prev, ruleId))
  }

  const handleUpdateRuleThreshold = <K extends keyof AuditRuleThresholds>(
    key: K,
    value: number,
  ) => {
    setRuleConfig((prev) => updateRuleThresholdInConfig(prev, key, value))
    if (key === 'fxMarkupThresholdBps') {
      setShipment((prev) => ({ ...prev, fxMarkupThresholdBps: Math.round(value) }))
    }
  }

  const handleResetRuleConfig = () => {
    setRuleConfig(resetAuditRuleConfig())
    setShipment((prev) => ({ ...prev, fxMarkupThresholdBps: 150 }))
  }

  const handleShipmentChange = (next: ShipmentContext) => {
    // When settlement currency changes, clear stale imported billedSettlementAmount so all rows recompute cleanly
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
      setRuleConfig((prev) =>
        updateRuleThresholdInConfig(prev, 'fxMarkupThresholdBps', next.fxMarkupThresholdBps!),
      )
    }
    setShipment(next)
  }

  const handleUpsertPolicy = (
    pol: Omit<CustomPolicyRule, 'id' | 'updatedAt'> & { id?: string },
  ) => {
    setCustomPolicies((prev) => upsertCustomPolicy(prev, pol))
  }

  const handleTogglePolicy = (id: string) => {
    setCustomPolicies((prev) => toggleCustomPolicy(prev, id))
  }

  const handleDeletePolicy = (id: string) => {
    setCustomPolicies((prev) => deleteCustomPolicy(prev, id))
  }

  const handleResetPolicies = () => {
    const fresh = DEFAULT_CUSTOM_POLICY_PRESETS.map((p) => ({ ...p }))
    setCustomPolicies(saveCustomPolicies(fresh))
  }

  const handleUpsertRateCard = (
    card: Omit<ContractRateCard, 'id' | 'updatedAt'> & { id?: string },
  ) => {
    setContractRateCards((prev) => upsertContractRateCard(prev, card))
  }

  const handleDeleteRateCard = (id: string) => {
    setContractRateCards((prev) => deleteContractRateCard(prev, id))
  }

  const handleResetRateCards = () => {
    const fresh = DEFAULT_CONTRACT_RATE_CARDS.map((c) => ({
      ...c,
      items: c.items.map((i) => ({ ...i })),
    }))
    setContractRateCards(saveContractRateCards(fresh))
  }

  const handleRestoreWorkspace = (summary: WorkspaceRestoreSummary) => {
    setCustomRuleOverrides(summary.customRuleOverrides)
    setLedgerRecords(summary.ledgerRecords)
    setContractRateCards(summary.contractRateCards)
    setCustomPolicies(summary.customPolicies)
    setRuleConfig(summary.auditRuleConfig)
    if (summary.auditRuleConfig.thresholds.fxMarkupThresholdBps !== undefined) {
      setShipment((prev) => ({
        ...prev,
        fxMarkupThresholdBps: summary.auditRuleConfig.thresholds.fxMarkupThresholdBps,
      }))
    }
  }

  const handleSaveContractRateCard = (
    name: string,
    items: QuoteBaselineItem[],
    ctxShipment: ShipmentContext,
  ) => {
    setContractRateCards((prev) =>
      upsertContractRateCard(prev, {
        name,
        forwarderName: ctxShipment.forwarderName || name,
        originPortCode: ctxShipment.originPortCode,
        transportMode: ctxShipment.transportMode,
        containerSize: ctxShipment.containerSize,
        fxMarkupLimitBps: ctxShipment.fxMarkupThresholdBps ?? 150,
        items: items.map((i) => ({ ...i })),
      }),
    )
  }

  const priorLedgerRefs = useMemo(
    () => ledgerRecordsToPriorRefs(ledgerRecords, activeRulesPack),
    [ledgerRecords, activeRulesPack],
  )

  // Exclude the currently saved/reopened ledger record itself from single-bill R8 self-match
  const singleBillPriorRefs = useMemo(
    () =>
      activeLedgerRecordId
        ? priorLedgerRefs.filter((r) => r.recordId !== activeLedgerRecordId)
        : priorLedgerRefs,
    [priorLedgerRefs, activeLedgerRecordId],
  )

  const r8HasHistoricalMatch = useMemo(() => {
    const ref = (shipment.shipmentRef ?? '').trim().toLowerCase()
    if (!ref) return false
    return singleBillPriorRefs.some((r) => r.shipmentRef.trim().toLowerCase() === ref)
  }, [shipment.shipmentRef, singleBillPriorRefs])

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

  const handleUpdateFindingDecision = (findingId: string, decision: FindingDecision) => {
    setFindingDecisions((prev) => {
      if (decision.status === 'dispute' && !decision.note?.trim()) {
        const next = { ...prev }
        delete next[findingId]
        return next
      }
      return {
        ...prev,
        [findingId]: {
          ...decision,
          decidedAt: new Date().toISOString().slice(0, 10),
        },
      }
    })
  }

  const handleResetFindingDecisions = () => {
    setFindingDecisions({})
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
    const snapshot: RevisionBaselineSnapshot = {
      label: `${shipment.shipmentRef || 'Demo v1'} · 初版账单`,
      capturedAt: new Date().toISOString(),
      items: billItems.map((b) => ({ ...b })),
      report: rawReport,
    }
    setRevisionBaseline(snapshot)
    setQuickFixUndoBillItems(billItems.map((b) => ({ ...b })))
    setBillItems(buildSampleBaitAndSwitchV2(billItems))
    setEditorTab('diff')
    showToast(
      locale === 'zh'
        ? '已生成货代更正版 v2 演示样本（含暗涨汇率与新增操作费）'
        : 'Generated sample bait-and-switch revised v2 invoice for diff audit',
    )
  }

  const ddResult = useMemo(() => {
    try {
      return calculateDD(ddInput)
    } catch {
      return null
    }
  }, [ddInput])

  const handleApplyRuleOverride = (kind: RulePackKind, data: RulesPack[RulePackKind]) => {
    setCustomRuleOverrides((prev) => {
      const next = { ...prev, [kind]: data }
      saveCustomRulesPackOverrides(next)
      return next
    })
  }

  const handleResetRuleOverride = (kind?: RulePackKind) => {
    setCustomRuleOverrides((prev) => {
      if (!kind) {
        saveCustomRulesPackOverrides({})
        return {}
      }
      const next = { ...prev }
      delete next[kind]
      saveCustomRulesPackOverrides(next)
      return next
    })
  }

  const handleSelectScenario = (scenario: DemoScenario) => {
    setActiveScenarioId(scenario.id)
    setActiveLedgerRecordId(null)
    setBypassSingleBillR8(true)
    setShipment({ ...scenario.shipment, benchmarkFxRates: { ...scenario.shipment.benchmarkFxRates } })
    setBillItems(scenario.billItems.map((b) => ({ ...b })))
    setQuoteItems(scenario.quoteItems.map((q) => ({ ...q })))
    if (scenario.ddSample) {
      setHasLinkedDD(true)
      setDdInput({
        ...scenario.ddSample,
        holidays: scenario.ddSample.holidays ? [...scenario.ddSample.holidays] : [],
        disputedDays: scenario.ddSample.disputedDays
          ? scenario.ddSample.disputedDays.map((d) => ({ ...d }))
          : [],
      })
      setDdTemplateId('USLAX_IMPORT_40HQ_SEPARATE')
    } else {
      setHasLinkedDD(false)
    }
    setSelectedLineId(null)
    setFindingDecisions({})
    setRevisionBaseline(null)
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
  }

  const handleResetBlank = () => {
    setActiveScenarioId(null)
    setActiveLedgerRecordId(null)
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

  const handleQuickBlockLine = (item: BillLineItem, canonicalId: string | null) => {
    const trimmedName = item.rawName.trim()
    if (!trimmedName) return
    setCustomPolicies((prev) => {
      const alreadyExists = prev.some(
        (p) =>
          p.enabled &&
          p.action === 'BLOCK_CHARGE' &&
          ((canonicalId && p.canonicalId === canonicalId) ||
            (!canonicalId && p.keywordPattern?.toLowerCase() === trimmedName.toLowerCase())),
      )
      if (alreadyExists) return prev
      return upsertCustomPolicy(prev, {
        name: locale === 'zh' ? `禁收「${trimmedName}」` : `Block "${trimmedName}"`,
        enabled: true,
        action: 'BLOCK_CHARGE',
        severity: 'error',
        canonicalId: canonicalId ?? undefined,
        keywordPattern: canonicalId ? undefined : trimmedName,
        policyNote:
          locale === 'zh'
            ? '从账单明细一键加入的企业永久禁收红线'
            : 'Quick-blocked from invoice line into permanent company policy',
      })
    })
    showToast(
      locale === 'zh'
        ? `已加入企业 R14 禁收红线：「${trimmedName}」`
        : `Added R14 block policy for "${trimmedName}"`,
    )
  }

  const handleApplyPaste = (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => {
    if (pasteTarget === 'bill') {
      const next = draftsToBillItems(drafts)
      setBillItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    } else if (pasteTarget === 'quote') {
      const next = draftsToQuoteItems(drafts)
      setQuoteItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    }
    setPasteTarget(null)
  }

  const handleApplyAiDrafts = (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => {
    const next = draftsToBillItems(drafts, 'ai-bill')
    setBillItems((prev) => (mode === 'replace' ? next : [...prev, ...next]))
    setExtensionsModalOpen(false)
    setActiveView('audit')
    setEditorTab('bill')
  }

  const handleApplyFileImport = (
    importedBills: BillLineItem[],
    importedQuotes: QuoteBaselineItem[],
    mode: 'replace' | 'append',
    detectedMeta?: ExtractedDebitNoteMetadata,
  ) => {
    if (fileImportTarget === 'soa') {
      setSoaItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
      if (mode === 'replace') {
        setSoaOverrides({})
      }
      setSoaForwarder(
        detectedMeta?.forwarderName || shipment.forwarderName || 'Imported Monthly SOA',
      )
      if (detectedMeta) {
        setSoaDefaultShipment((prev) => ({
          ...prev,
          ...(detectedMeta.forwarderName ? { forwarderName: detectedMeta.forwarderName } : {}),
          ...(detectedMeta.originPortCode ? { originPortCode: detectedMeta.originPortCode } : {}),
          ...(detectedMeta.destinationRegion
            ? { destinationRegion: detectedMeta.destinationRegion }
            : {}),
          ...(detectedMeta.incoterm ? { incoterm: detectedMeta.incoterm } : {}),
        }))
      }
    } else if (fileImportTarget === 'bill') {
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
    } else if (fileImportTarget === 'quote') {
      setQuoteItems((prev) => (mode === 'replace' ? importedQuotes : [...prev, ...importedQuotes]))
    }
    setFileImportTarget(null)
    setDroppedImportFile(null)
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
    setActiveView('audit')
    showToast(
      locale === 'zh'
        ? `已将 D&D 账单（${payload.currency} ${payload.invoicedMajor.toFixed(2)}，核定 ${payload.auditedMajor.toFixed(2)}）同步至单票审计台`
        : `Synced D&D (${payload.currency} ${payload.invoicedMajor.toFixed(2)}, audited ${payload.auditedMajor.toFixed(2)}) into Single-Bill Audit`,
    )
  }

  const handleLoadSoaDemo = () => {
    setSoaForwarder(MONTHLY_SOA_DEMO.forwarderName)
    setSoaDefaultShipment({
      ...MONTHLY_SOA_DEMO.defaultShipment,
      benchmarkFxRates: { ...MONTHLY_SOA_DEMO.defaultShipment.benchmarkFxRates },
    })
    setSoaOverrides(MONTHLY_SOA_DEMO.perBlOverrides)
    setSoaItems(MONTHLY_SOA_DEMO.billItems.map((i) => ({ ...i })))
  }

  const handleDrillIntoSoaShipment = (item: BatchShipmentAuditItem) => {
    setActiveScenarioId(null)
    setActiveLedgerRecordId(null)
    setShipment({ ...item.shipment, benchmarkFxRates: { ...item.shipment.benchmarkFxRates } })
    setBillItems(item.billItems.map((b) => ({ ...b })))
    setQuoteItems([])
    setHasLinkedDD(false)
    setSelectedLineId(null)
    setFindingDecisions({})
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
    setActiveView('audit')
  }

  const handleArchiveSoaToLedger = async (
    shipments: BatchShipmentAuditItem[],
  ): Promise<{ added: number; skipped: number }> => {
    const existingRefs = new Set(
      ledgerRecords.map((r) => `${r.shipmentRef.trim().toLowerCase()}::${r.forwarderName.trim().toLowerCase()}`),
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

  const handleLoadCompareDemo = () => {
    setCompareShipment({
      ...QUOTE_COMPARE_DEMO.shipment,
      benchmarkFxRates: { ...QUOTE_COMPARE_DEMO.shipment.benchmarkFxRates },
    })
    setCompareOffers(
      QUOTE_COMPARE_DEMO.offers.map((o) => ({
        ...o,
        quotedFxRates: o.quotedFxRates ? { ...o.quotedFxRates } : undefined,
        items: o.items.map((i) => ({ ...i })),
      })),
    )
  }

  const handleLockWinnerAsBaseline = (
    forwarderName: string,
    lockedItems: QuoteBaselineItem[],
    rfqShipment: ShipmentContext,
  ) => {
    setActiveScenarioId(null)
    setActiveLedgerRecordId(null)
    setShipment({
      ...rfqShipment,
      forwarderName,
      benchmarkFxRates: { ...rfqShipment.benchmarkFxRates },
    })
    setQuoteItems(lockedItems.map((q) => ({ ...q })))
    setSelectedLineId(null)
    setEditorTab('quote')
    setActiveView('audit')
  }

  const handleLocateLine = (lineItemId: string) => {
    setEditorTab('bill')
    setSelectedLineId(lineItemId)
    const el = document.getElementById(`bill-row-${lineItemId}`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  const handleSaveToLedger = async () => {
    const includeDD = activeView === 'dd' || hasLinkedDD
    const record = createLedgerRecord({
      shipment,
      billItems,
      quoteItems,
      report,
      findingDecisions,
      waivedCount: resolvedAudit.waivedCount,
      ddInput: includeDD ? ddInput : undefined,
      ddResult: includeDD && ddResult ? ddResult : undefined,
    })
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

  const handleReopenRecord = (record: LedgerRecord) => {
    setActiveScenarioId(null)
    setActiveLedgerRecordId(record.id)
    setShipment({ ...record.shipment, benchmarkFxRates: { ...record.shipment.benchmarkFxRates } })
    setBillItems(record.billItems.map((b) => ({ ...b })))
    setQuoteItems(record.quoteItems.map((q) => ({ ...q })))
    if (record.ddSnapshot) {
      setHasLinkedDD(true)
      setDdInput({
        ...record.ddSnapshot.input,
        holidays: record.ddSnapshot.input.holidays ? [...record.ddSnapshot.input.holidays] : [],
        disputedDays: record.ddSnapshot.input.disputedDays
          ? record.ddSnapshot.input.disputedDays.map((d) => ({ ...d }))
          : [],
      })
      setDdTemplateId(null)
    } else {
      setHasLinkedDD(false)
    }
    setSelectedLineId(null)
    setFindingDecisions(record.findingDecisions ? { ...record.findingDecisions } : {})
    setEditorTab('bill')
    setActiveView('audit')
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

  return (
    <div className="min-h-screen bg-[#f6f7f9] text-zinc-900">
      <TopBar
        locale={locale}
        activeView={activeView}
        ledgerCount={ledgerRecords.length}
        customRuleCount={
          Object.keys(customRuleOverrides).length +
          activePolicyCount +
          ruleConfig.disabledRuleIds.length +
          customThresholdCount
        }
        justSaved={justSaved}
        onSwitchView={setActiveView}
        onSaveToLedger={() => void handleSaveToLedger()}
        onOpenDisputeExport={() => setExportModalOpen(true)}
        onOpenExtensions={() => {
          setExtensionsInitialTab('engine')
          setExtensionsModalOpen(true)
        }}
        onOpenReference={() => setReferenceModalOpen(true)}
        onToggleLocale={() => setLocale((prev) => (prev === 'zh' ? 'en' : 'zh'))}
      />

      <main className="no-print mx-auto max-w-[1440px] space-y-3.5 px-4 py-4 sm:px-6">
        {pendingSharedRules && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
              pendingSharedRules.valid
                ? 'border-zinc-300 bg-white text-zinc-900'
                : 'border-red-300 bg-red-50 text-red-900'
            }`}
          >
            <div>
              <p className="font-semibold">
                {pendingSharedRules.valid
                  ? locale === 'zh'
                    ? `收到零服务器团队分享配置（${[
                        pendingSharedRules.includedKinds.length > 0
                          ? `${pendingSharedRules.includedKinds.length} 项规则包`
                          : null,
                        pendingSharedRules.validRateCards.length > 0
                          ? `${pendingSharedRules.validRateCards.length} 套协议价目表`
                          : null,
                        pendingSharedRules.validCustomPolicies.length > 0
                          ? `${pendingSharedRules.validCustomPolicies.length} 条企业红线`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' + ')}，已通过严格校验）`
                    : `Received validated Team Share (${pendingSharedRules.includedKinds.length} rule pack(s), ${pendingSharedRules.validRateCards.length} rate card(s), ${pendingSharedRules.validCustomPolicies.length} policy rule(s))`
                  : locale === 'zh'
                    ? '团队分享链接校验失败，已安全拦截（未修改本地规则）'
                    : 'Shared rule link failed validation and was safely blocked'}
              </p>
              {pendingSharedRules.valid ? (
                <p className="mt-0.5 text-zinc-600">
                  {pendingSharedRules.bundle?.teamNote
                    ? `${locale === 'zh' ? '团队备注' : 'Note'}：${pendingSharedRules.bundle.teamNote} · `
                    : ''}
                  {pendingSharedRules.includedKinds.length > 0
                    ? `${locale === 'zh' ? '规则：' : 'Rules: '}${pendingSharedRules.includedKinds.join(', ')}`
                    : ''}
                  {pendingSharedRules.validRateCards.length > 0
                    ? `${pendingSharedRules.includedKinds.length > 0 ? ' · ' : ''}${locale === 'zh' ? '协议库：' : 'Rate Cards: '}${pendingSharedRules.validRateCards.map((c) => c.name).slice(0, 2).join(' / ')}`
                    : ''}
                  {pendingSharedRules.validCustomPolicies.length > 0
                    ? `${pendingSharedRules.includedKinds.length > 0 || pendingSharedRules.validRateCards.length > 0 ? ' · ' : ''}${locale === 'zh' ? '红线：' : 'Policies: '}${pendingSharedRules.validCustomPolicies.map((p) => p.name).slice(0, 2).join(' / ')}`
                    : ''}
                  {pendingSharedRules.bundle?.sharedAt ? ` (${pendingSharedRules.bundle.sharedAt})` : ''}
                </p>
              ) : (
                <p className="mt-0.5 text-red-700">
                  {pendingSharedRules.issues[0]
                    ? locale === 'zh'
                      ? pendingSharedRules.issues[0].messageZh
                      : pendingSharedRules.issues[0].messageEn
                    : ''}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {pendingSharedRules.valid && (
                <button
                  type="button"
                  onClick={handleApplySharedRules}
                  className="cursor-pointer rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                >
                  {locale === 'zh' ? '应用到我的工作台' : 'Apply to Workspace'}
                </button>
              )}
              <button
                type="button"
                onClick={clearShareHash}
                className="cursor-pointer rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                {locale === 'zh' ? '忽略' : 'Dismiss'}
              </button>
            </div>
          </div>
        )}

        {activeView === 'audit' && (
          <>
            <DemoBar
              locale={locale}
              scenarios={DEMO_SCENARIOS}
              activeScenarioId={activeScenarioId}
              onSelectScenario={handleSelectScenario}
              onResetBlank={handleResetBlank}
            />

            <KpiSummaryStrip
              locale={locale}
              report={report}
              shipment={shipment}
              billItems={billItems}
              waivedCount={resolvedAudit.waivedCount}
              waivedAmountMinor={resolvedAudit.waivedAmountMinor}
            />

            <ShipmentContextPanel
              locale={locale}
              shipment={shipment}
              billItems={billItems}
              rulesPack={activeRulesPack}
              onChange={handleShipmentChange}
            />

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
              <div className="xl:col-span-8">
                <BillEditorTable
                  locale={locale}
                  activeTab={editorTab}
                  onTabChange={setEditorTab}
                  shipment={shipment}
                  billItems={billItems}
                  quoteItems={quoteItems}
                  report={report}
                  selectedLineId={selectedLineId}
                  onSelectLine={setSelectedLineId}
                  onChangeBillItems={setBillItems}
                  onChangeQuoteItems={setQuoteItems}
                  onOpenPasteModal={setPasteTarget}
                  onOpenFileModal={setFileImportTarget}
                  rulesPack={activeRulesPack}
                  contractRateCards={contractRateCards}
                  onSaveAsRateCard={(name, items) =>
                    handleSaveContractRateCard(name, items, shipment)
                  }
                  onQuickBlockLine={handleQuickBlockLine}
                  onLearnChargeAlias={handleLearnChargeAlias}
                  revisionBaseline={revisionBaseline}
                  ledgerRecords={ledgerRecords}
                  onLockCurrentAsBaseline={handleLockCurrentAsRevisionBaseline}
                  onSelectLedgerAsBaseline={handleSelectLedgerAsRevisionBaseline}
                  onLoadDemoBaitAndSwitch={handleLoadDemoBaitAndSwitch}
                  onClearRevisionBaseline={() => setRevisionBaseline(null)}
                />
              </div>

              <div className="xl:col-span-4">
                <FindingsInspector
                  locale={locale}
                  report={rawReport}
                  shipment={shipment}
                  billItems={billItems}
                  selectedLineId={selectedLineId}
                  findingDecisions={findingDecisions}
                  waivedCount={resolvedAudit.waivedCount}
                  pendingEvidenceCount={resolvedAudit.pendingEvidenceCount}
                  waivedAmountMinor={resolvedAudit.waivedAmountMinor}
                  onUpdateDecision={handleUpdateFindingDecision}
                  onResetDecisions={handleResetFindingDecisions}
                  onLocateLine={handleLocateLine}
                  onApplyQuickFix={handleApplyQuickFix}
                  onApplyAllQuickFixes={handleApplyAllQuickFixes}
                  canUndoFix={Boolean(quickFixUndoBillItems)}
                  onUndoFix={handleUndoQuickFix}
                  r8Bypassed={bypassSingleBillR8}
                  r8HasHistoricalMatch={r8HasHistoricalMatch}
                  onToggleR8Bypass={() => setBypassSingleBillR8((v) => !v)}
                  ddSample={hasLinkedDD ? ddInput : undefined}
                  onOpenDDWorkbench={() => setActiveView('dd')}
                  activePolicyCount={activePolicyCount}
                  onOpenPolicies={() => {
                    setExtensionsInitialTab('policies')
                    setExtensionsModalOpen(true)
                  }}
                  disabledRuleIds={ruleConfig.disabledRuleIds}
                  customThresholdCount={customThresholdCount}
                  onOpenRuleEngine={() => {
                    setExtensionsInitialTab('engine')
                    setExtensionsModalOpen(true)
                  }}
                />
              </div>
            </div>
          </>
        )}

        {activeView !== 'audit' && (
          <Suspense
            fallback={
              <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 shadow-2xs">
                {locale === 'zh' ? '正在加载本地工作台模块...' : 'Loading local workspace module...'}
              </div>
            }
          >
            {activeView === 'soa' && (
              <SoaBatchView
                locale={locale}
                forwarderName={soaForwarder}
                defaultShipment={soaDefaultShipment}
                billItems={soaItems}
                perBlOverrides={soaOverrides}
                priorLedgerRefs={priorLedgerRefs}
                contractRateCards={contractRateCards}
                customPolicies={customPolicies}
                ruleConfig={ruleConfig}
                rulesPack={activeRulesPack}
                onLoadDemo={handleLoadSoaDemo}
                onOpenImportModal={() => setFileImportTarget('soa')}
                onDrillIntoShipment={handleDrillIntoSoaShipment}
                onArchiveAllToLedger={handleArchiveSoaToLedger}
              />
            )}

            {activeView === 'compare' && (
              <QuoteCompareView
                locale={locale}
                shipment={compareShipment}
                offers={compareOffers}
                rulesPack={activeRulesPack}
                onChangeShipment={setCompareShipment}
                onChangeOffers={setCompareOffers}
                onLoadDemo={handleLoadCompareDemo}
                onLockWinnerAsBaseline={handleLockWinnerAsBaseline}
                onSaveAsContractCard={(fwd, items, rfq) =>
                  handleSaveContractRateCard(
                    `${fwd} · ${rfq.originPortCode || 'ANY'} ${rfq.transportMode === 'FCL' ? (rfq.containerSize ?? '40HQ') : rfq.transportMode}`,
                    items,
                    { ...rfq, forwarderName: fwd },
                  )
                }
              />
            )}

            {activeView === 'dd' && (
              <DDWorkbench
                locale={locale}
                activeTemplateId={ddTemplateId}
                input={ddInput}
                rulesPack={activeRulesPack}
                shipmentRef={shipment.shipmentRef}
                onChange={(next, nextTplId) => {
                  setDdInput(next)
                  setHasLinkedDD(true)
                  if (nextTplId !== undefined) setDdTemplateId(nextTplId)
                }}
                onSyncToSingleBill={handleSyncDDToSingleBill}
              />
            )}

            {activeView === 'ledger' && (
              <LedgerView
                locale={locale}
                records={ledgerRecords}
                onReopenRecord={handleReopenRecord}
                onUpdateStatus={(id, st) => void handleUpdateLedgerStatus(id, st)}
                onUpdateSettlement={(id, patch) => void handleUpdateLedgerSettlement(id, patch)}
                onDeleteRecord={(id) => void handleDeleteRecord(id)}
                onClearAll={() => void handleClearLedger()}
                onRestoreBackup={handleRestoreLedger}
              />
            )}
          </Suspense>
        )}
      </main>

      {pasteTarget && (
        <TextPasteModal
          locale={locale}
          target={pasteTarget}
          shipment={shipment}
          onApply={handleApplyPaste}
          onClose={() => setPasteTarget(null)}
        />
      )}

      <Suspense fallback={null}>
        {fileImportTarget && (
          <FileImportModal
            locale={locale}
            target={fileImportTarget}
            shipment={fileImportTarget === 'soa' ? soaDefaultShipment : shipment}
            rulesPack={activeRulesPack}
            initialFile={droppedImportFile}
            onApply={handleApplyFileImport}
            onClose={() => {
              setFileImportTarget(null)
              setDroppedImportFile(null)
            }}
          />
        )}

        {exportModalOpen && (
          <DisputeExportModal
            locale={locale}
            shipment={shipment}
            billItems={billItems}
            report={report}
            waivedFindings={resolvedAudit.waivedFindings}
            ddInput={ddInput}
            ddResult={ddResult}
            defaultIncludeDD={activeView === 'dd' || hasLinkedDD}
            onClose={() => setExportModalOpen(false)}
          />
        )}

        {extensionsModalOpen && (
          <SettingsAndExtensionsModal
            locale={locale}
            initialTab={extensionsInitialTab}
            activeRulesPack={activeRulesPack}
            customOverrides={customRuleOverrides}
            contractRateCards={contractRateCards}
            customPolicies={customPolicies}
            ruleConfig={ruleConfig}
            currentReport={rawReport}
            shipment={shipment}
            onToggleRule={handleToggleRuleEnabled}
            onUpdateRuleThreshold={handleUpdateRuleThreshold}
            onResetRuleConfig={handleResetRuleConfig}
            onRemoveLearnedAlias={handleRemoveLearnedAlias}
            onApplyRuleOverride={handleApplyRuleOverride}
            onResetRuleOverride={handleResetRuleOverride}
            onUpsertRateCard={handleUpsertRateCard}
            onDeleteRateCard={handleDeleteRateCard}
            onResetRateCards={handleResetRateCards}
            onUpsertPolicy={handleUpsertPolicy}
            onTogglePolicy={handleTogglePolicy}
            onDeletePolicy={handleDeletePolicy}
            onResetPolicies={handleResetPolicies}
            onRestoreWorkspace={handleRestoreWorkspace}
            onApplyAiDrafts={handleApplyAiDrafts}
            onClose={() => setExtensionsModalOpen(false)}
          />
        )}

        {referenceModalOpen && (
          <AuditReferenceModal
            locale={locale}
            onClose={() => setReferenceModalOpen(false)}
          />
        )}
      </Suspense>

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toastMsg}
        </div>
      )}
      {globalFileDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-6 backdrop-blur-xs">
          <div className="max-w-md rounded-xl border border-dashed border-zinc-400 bg-white px-8 py-8 text-center shadow-2xl">
            <p className="text-sm font-semibold text-zinc-950">
              {locale === 'zh'
                ? '松开鼠标，立即在本地解析对账单'
                : 'Drop Debit Note to Parse Locally'}
            </p>
            <p className="mt-1.5 text-xs text-zinc-500">
              {locale === 'zh'
                ? '支持 .xlsx / .csv (UTF-8 & GBK) / 文字型 .pdf · 自动识别单头与合并提单号 · 数据不出本地'
                : 'Supports .xlsx / .csv (UTF-8 & GBK) / digital .pdf · Auto header & merged B/L detection · Local only'}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
