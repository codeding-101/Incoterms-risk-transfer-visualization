import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import {
  loadCustomRulesPackOverrides,
  saveCustomRulesPackOverrides,
  type RulePackKind,
} from '@/rules/rulePackValidator'
import { runFreightAudit, type BillLineItem, type QuoteBaselineItem, type ShipmentContext } from '@/domain/audit/auditPipeline'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { BLANK_SHIPMENT_CONTEXT, DEMO_SCENARIOS, type DemoScenario } from '@/demos/scenarios'
import { draftsToBillItems, draftsToQuoteItems, type ParsedChargeDraft } from '@/importers/textParser'
import {
  clearLedgerRecords,
  createLedgerRecord,
  deleteLedgerRecord,
  listLedgerRecords,
  restoreLedgerBackup,
  saveLedgerRecord,
  type LedgerRecord,
} from '@/storage/auditLedger'
import { TopBar, type WorkspaceView } from './ui/components/TopBar'
import { DemoBar } from './ui/components/DemoBar'
import { KpiSummaryStrip } from './ui/components/KpiSummaryStrip'
import { ShipmentContextPanel } from './ui/components/ShipmentContextPanel'
import { BillEditorTable } from './ui/components/BillEditorTable'
import { FindingsInspector } from './ui/components/FindingsInspector'
import { TextPasteModal } from './ui/components/TextPasteModal'
import { FileImportModal } from './ui/components/FileImportModal'
import { DisputeExportModal } from './ui/components/DisputeExportModal'
import { SettingsAndExtensionsModal } from './ui/components/SettingsAndExtensionsModal'
import { DDWorkbench } from './ui/components/dd/DDWorkbench'
import { LedgerView } from './ui/components/ledger/LedgerView'
import type { Locale } from './ui/i18n'

const DEFAULT_DEMO = DEMO_SCENARIOS[1]! // CIF Ningbo 3x40HQ showcasing all 6 rules + quote baseline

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

  const [customRuleOverrides, setCustomRuleOverrides] = useState<Partial<RulesPack>>(() =>
    loadCustomRulesPackOverrides(),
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
  const [pasteTarget, setPasteTarget] = useState<'bill' | 'quote' | null>(null)
  const [fileImportTarget, setFileImportTarget] = useState<'bill' | 'quote' | null>(null)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false)

  const [ledgerRecords, setLedgerRecords] = useState<LedgerRecord[]>([])
  const [justSaved, setJustSaved] = useState(false)

  useEffect(() => {
    void listLedgerRecords()
      .then(setLedgerRecords)
      .catch(() => setLedgerRecords([]))
  }, [])

  const report = useMemo(
    () =>
      runFreightAudit(
        {
          shipment,
          billItems,
          quoteItems,
        },
        { rulesPack: activeRulesPack },
      ),
    [shipment, billItems, quoteItems, activeRulesPack],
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
    setEditorTab('bill')
  }

  const handleResetBlank = () => {
    setActiveScenarioId(null)
    setShipment({
      ...BLANK_SHIPMENT_CONTEXT,
      benchmarkFxRates: { ...BLANK_SHIPMENT_CONTEXT.benchmarkFxRates },
    })
    setBillItems([])
    setQuoteItems([])
    setHasLinkedDD(false)
    setSelectedLineId(null)
    setEditorTab('bill')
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
    if (fileImportTarget === 'bill') {
      setBillItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
    } else if (fileImportTarget === 'quote') {
      setQuoteItems((prev) => (mode === 'replace' ? importedQuotes : [...prev, ...importedQuotes]))
    }
    setFileImportTarget(null)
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
    const refreshed = await listLedgerRecords()
    setLedgerRecords(refreshed)
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1800)
  }

  const handleReopenRecord = (record: LedgerRecord) => {
    setActiveScenarioId(null)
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
        customRuleCount={Object.keys(customRuleOverrides).length}
        justSaved={justSaved}
        onSwitchView={setActiveView}
        onSaveToLedger={() => void handleSaveToLedger()}
        onOpenDisputeExport={() => setExportModalOpen(true)}
        onOpenExtensions={() => setExtensionsModalOpen(true)}
        onToggleLocale={() => setLocale((prev) => (prev === 'zh' ? 'en' : 'zh'))}
      />

      <main className="no-print mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
        {activeView === 'audit' && (
          <>
            <DemoBar
              locale={locale}
              scenarios={DEMO_SCENARIOS}
              activeScenarioId={activeScenarioId}
              onSelectScenario={handleSelectScenario}
              onResetBlank={handleResetBlank}
            />

            <KpiSummaryStrip locale={locale} report={report} />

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
                />
              </div>

              <div className="xl:col-span-4">
                <FindingsInspector
                  locale={locale}
                  report={report}
                  selectedLineId={selectedLineId}
                  onLocateLine={handleLocateLine}
                  ddSample={hasLinkedDD ? ddInput : undefined}
                  onOpenDDWorkbench={() => setActiveView('dd')}
                />
              </div>
            </div>
          </>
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
            onDeleteRecord={(id) => void handleDeleteRecord(id)}
            onClearAll={() => void handleClearLedger()}
            onRestoreBackup={handleRestoreLedger}
          />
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

      {fileImportTarget && (
        <FileImportModal
          locale={locale}
          target={fileImportTarget}
          shipment={shipment}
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
          activeRulesPack={activeRulesPack}
          customOverrides={customRuleOverrides}
          shipment={shipment}
          onApplyRuleOverride={handleApplyRuleOverride}
          onResetRuleOverride={handleResetRuleOverride}
          onApplyAiDrafts={handleApplyAiDrafts}
          onClose={() => setExtensionsModalOpen(false)}
        />
      )}
    </div>
  )
}
