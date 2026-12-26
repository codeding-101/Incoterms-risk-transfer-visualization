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
import { applyQuickFix } from '@/domain/audit/quickFix'
import type { BatchShipmentAuditItem } from '@/domain/audit/batchAudit'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { BLANK_SHIPMENT_CONTEXT, DEMO_SCENARIOS, type DemoScenario } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'
import type { ForwarderQuoteOffer } from '@/domain/quote/quoteComparator'
import { draftsToBillItems, draftsToQuoteItems, type ParsedChargeDraft } from '@/importers/textParser'
import {
  clearLedgerRecords,
  createLedgerRecord,
  deleteLedgerRecord,
  ledgerRecordsToPriorRefs,
  listLedgerRecords,
  restoreLedgerBackup,
  saveLedgerRecord,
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
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import type { WorkspaceRestoreSummary } from '@/storage/workspaceBackup'
import { TopBar, type WorkspaceView } from './ui/components/TopBar'
import { DemoBar } from './ui/components/DemoBar'
import { KpiSummaryStrip } from './ui/components/KpiSummaryStrip'
import { ShipmentContextPanel } from './ui/components/ShipmentContextPanel'
import { BillEditorTable } from './ui/components/BillEditorTable'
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
  const activePolicyCount = useMemo(
    () => customPolicies.filter((p) => p.enabled).length,
    [customPolicies],
  )
  const activeRulesPack = useMemo<RulesPack>(
    () => ({
      ...DEFAULT_RULES_PACK,
      ...customRuleOverrides,
    }),
    [customRuleOverrides],
  )

  const [editorTab, setEditorTab] = useState<'bill' | 'quote'>('bill')
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null)
  const [quickFixUndoBillItems, setQuickFixUndoBillItems] = useState<BillLineItem[] | null>(null)
  const [pasteTarget, setPasteTarget] = useState<'bill' | 'quote' | null>(null)
  const [fileImportTarget, setFileImportTarget] = useState<'bill' | 'quote' | 'soa' | null>(null)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false)
  const [extensionsInitialTab, setExtensionsInitialTab] = useState<
    'rules' | 'contracts' | 'policies' | 'ai'
  >('rules')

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

  // Power-user keyboard shortcuts (Alt+1..5 switch workspace tabs, Esc closes open modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pasteTarget) setPasteTarget(null)
        else if (fileImportTarget) setFileImportTarget(null)
        else if (exportModalOpen) setExportModalOpen(false)
        else if (extensionsModalOpen) setExtensionsModalOpen(false)
        return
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
  }, [pasteTarget, fileImportTarget, exportModalOpen, extensionsModalOpen])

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
    clearShareHash()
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

  const report = useMemo(
    () =>
      runFreightAudit(
        {
          shipment,
          billItems,
          quoteItems,
          priorLedgerRefs: singleBillPriorRefs,
          customPolicies,
        },
        { rulesPack: activeRulesPack },
      ),
    [shipment, billItems, quoteItems, singleBillPriorRefs, customPolicies, activeRulesPack],
  )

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
    setQuickFixUndoBillItems(null)
    setEditorTab('bill')
  }

  const handleResetBlank = () => {
    setActiveScenarioId(null)
    setActiveLedgerRecordId(null)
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
  }

  const handleUndoQuickFix = () => {
    if (!quickFixUndoBillItems) return
    setBillItems(quickFixUndoBillItems)
    setQuickFixUndoBillItems(null)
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
  ) => {
    if (fileImportTarget === 'soa') {
      setSoaItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
      if (mode === 'replace') {
        setSoaOverrides({})
      }
      setSoaForwarder(shipment.forwarderName || 'Imported Monthly SOA')
    } else if (fileImportTarget === 'bill') {
      setBillItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
    } else if (fileImportTarget === 'quote') {
      setQuoteItems((prev) => (mode === 'replace' ? importedQuotes : [...prev, ...importedQuotes]))
    }
    setFileImportTarget(null)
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
      ddInput: includeDD ? ddInput : undefined,
      ddResult: includeDD && ddResult ? ddResult : undefined,
    })
    await saveLedgerRecord(record)
    setActiveLedgerRecordId(record.id)
    const refreshed = await listLedgerRecords()
    setLedgerRecords(refreshed)
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1800)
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

  const handleClearLedger = async () => {
    await clearLedgerRecords()
    setLedgerRecords([])
  }

  const handleRestoreLedger = async (records: LedgerRecord[], mode: 'merge' | 'replace') => {
    const refreshed = await restoreLedgerBackup(records, mode)
    setLedgerRecords(refreshed)
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        locale={locale}
        activeView={activeView}
        ledgerCount={ledgerRecords.length}
        customRuleCount={Object.keys(customRuleOverrides).length + activePolicyCount}
        justSaved={justSaved}
        onSwitchView={setActiveView}
        onSaveToLedger={() => void handleSaveToLedger()}
        onOpenDisputeExport={() => setExportModalOpen(true)}
        onOpenExtensions={() => {
          setExtensionsInitialTab('rules')
          setExtensionsModalOpen(true)
        }}
        onToggleLocale={() => setLocale((prev) => (prev === 'zh' ? 'en' : 'zh'))}
      />

      <main className="no-print mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
        {pendingSharedRules && (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs shadow-2xs ${
              pendingSharedRules.valid
                ? 'border-indigo-300 bg-indigo-50 text-indigo-950'
                : 'border-rose-300 bg-rose-50 text-rose-900'
            }`}
          >
            <div>
              <p className="font-bold">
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
                <p className="mt-0.5 text-indigo-800">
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
                <p className="mt-0.5 text-rose-700">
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
                  className="cursor-pointer rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  {locale === 'zh' ? '应用到我的工作台' : 'Apply to Workspace'}
                </button>
              )}
              <button
                type="button"
                onClick={clearShareHash}
                className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
            />

            <ShipmentContextPanel
              locale={locale}
              shipment={shipment}
              rulesPack={activeRulesPack}
              onChange={setShipment}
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
                />
              </div>

              <div className="xl:col-span-4">
                <FindingsInspector
                  locale={locale}
                  report={report}
                  shipment={shipment}
                  billItems={billItems}
                  selectedLineId={selectedLineId}
                  onLocateLine={handleLocateLine}
                  onApplyQuickFix={handleApplyQuickFix}
                  canUndoFix={Boolean(quickFixUndoBillItems)}
                  onUndoFix={handleUndoQuickFix}
                  ddSample={hasLinkedDD ? ddInput : undefined}
                  onOpenDDWorkbench={() => setActiveView('dd')}
                  activePolicyCount={activePolicyCount}
                  onOpenPolicies={() => {
                    setExtensionsInitialTab('policies')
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
                onChange={(next, nextTplId) => {
                  setDdInput(next)
                  setHasLinkedDD(true)
                  if (nextTplId !== undefined) setDdTemplateId(nextTplId)
                }}
              />
            )}

            {activeView === 'ledger' && (
              <LedgerView
                locale={locale}
                records={ledgerRecords}
                onReopenRecord={handleReopenRecord}
                onUpdateStatus={(id, st) => void handleUpdateLedgerStatus(id, st)}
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
            onApply={handleApplyFileImport}
            onClose={() => setFileImportTarget(null)}
          />
        )}

        {exportModalOpen && (
          <DisputeExportModal
            locale={locale}
            shipment={shipment}
            billItems={billItems}
            report={report}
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
            shipment={shipment}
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
      </Suspense>
    </div>
  )
}
