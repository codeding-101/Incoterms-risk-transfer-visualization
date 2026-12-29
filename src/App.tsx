import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import type { LedgerRecord } from '@/storage/auditLedger'
import { loadSavedLocale, saveLocalePreference } from '@/storage/workspaceDraft'
import { DEFAULT_SINGLE_BILL_DEMO, DEMO_SCENARIO_CATALOG } from '@/demos/defaultScenario'
import { TopBar, type WorkspaceView } from './ui/components/TopBar'
import { DemoBar } from './ui/components/DemoBar'
import { KpiSummaryStrip } from './ui/components/KpiSummaryStrip'
import { ShipmentContextPanel } from './ui/components/ShipmentContextPanel'
import { BillEditorTable } from './ui/components/BillEditorTable'
import { FindingsInspector } from './ui/components/FindingsInspector'
import { SharedRulesBanner } from './ui/components/SharedRulesBanner'
import { WorkspaceDraftBanner } from './ui/components/WorkspaceDraftBanner'
import { WorkspaceFooter } from './ui/components/WorkspaceFooter'
import { WorkspaceOverlays } from './ui/components/WorkspaceOverlays'
import { useWorkspaceGovernance } from './ui/hooks/useWorkspaceGovernance'
import { useLedgerController } from './ui/hooks/useLedgerController'
import { useAuditSession } from './ui/hooks/useAuditSession'
import { useGlobalShortcutsAndDrop } from './ui/hooks/useGlobalShortcutsAndDrop'
import type { Locale } from './ui/i18n'

const TextPasteModal = lazy(() =>
  import('./ui/components/TextPasteModal').then((m) => ({ default: m.TextPasteModal })),
)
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

export function App() {
  const [locale, setLocale] = useState<Locale>(() => loadSavedLocale())
  const [activeView, setActiveView] = useState<WorkspaceView>('audit')
  const [pasteTarget, setPasteTarget] = useState<'bill' | 'quote' | null>(null)
  const [fileImportTarget, setFileImportTarget] = useState<'bill' | 'quote' | 'soa' | null>(null)
  const [droppedImportFile, setDroppedImportFile] = useState<File | null>(null)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false)
  const [referenceModalMode, setReferenceModalMode] = useState<'closed' | 'guide' | 'disclaimer'>('closed')
  const [extensionsInitialTab, setExtensionsInitialTab] = useState<
    'engine' | 'rules' | 'contracts' | 'policies' | 'ai'
  >('engine')
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [pendingRestoredLedger, setPendingRestoredLedger] = useState<LedgerRecord[] | null>(null)
  const [pendingFxSyncBps, setPendingFxSyncBps] = useState<number | null>(null)

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev))
    }, 2600)
  }, [])

  const gov = useWorkspaceGovernance({
    locale,
    showToast,
    onSyncFxThresholdToShipment: setPendingFxSyncBps,
    onLedgerRestored: setPendingRestoredLedger,
  })

  const [shipmentRefForLedger, setShipmentRefForLedger] = useState<string | undefined>(
    DEFAULT_SINGLE_BILL_DEMO.shipment.shipmentRef,
  )

  const ledger = useLedgerController({
    locale,
    activeRulesPack: gov.activeRulesPack,
    shipmentRef: shipmentRefForLedger,
    showToast,
  })

  const session = useAuditSession({
    locale,
    activeView,
    exportModalOpen,
    activeRulesPack: gov.activeRulesPack,
    customPolicies: gov.customPolicies,
    ruleConfig: gov.ruleConfig,
    singleBillPriorRefs: ledger.singleBillPriorRefs,
    onSyncFxThresholdFromShipment: gov.syncFxThresholdFromShipment,
    onSetActiveLedgerRecordId: ledger.setActiveLedgerRecordId,
    onSwitchView: setActiveView,
    showToast,
  })

  useEffect(() => {
    setShipmentRefForLedger(session.shipment.shipmentRef)
  }, [session.shipment.shipmentRef])

  useEffect(() => {
    if (!pendingRestoredLedger) return
    ledger.setLedgerRecords(pendingRestoredLedger)
    setPendingRestoredLedger(null)
  }, [pendingRestoredLedger, ledger])

  useEffect(() => {
    if (pendingFxSyncBps === null) return
    session.setShipment((prev) => ({ ...prev, fxMarkupThresholdBps: pendingFxSyncBps }))
    setPendingFxSyncBps(null)
  }, [pendingFxSyncBps, session])

  const triggerSaveToLedger = useCallback(() => {
    const includeDD = activeView === 'dd' || session.hasLinkedDD
    void ledger.saveCurrentToLedger({
      shipment: session.shipment,
      billItems: session.billItems,
      quoteItems: session.quoteItems,
      report: session.report,
      findingDecisions: session.findingDecisions,
      waivedCount: session.resolvedAudit.waivedCount,
      ddInput: includeDD && session.ddInput ? session.ddInput : undefined,
      ddResult: includeDD && session.ddResult ? session.ddResult : undefined,
    })
    session.clearSavedDraft()
  }, [activeView, ledger, session])

  const { globalFileDragging } = useGlobalShortcutsAndDrop({
    activeView,
    hasPasteModal: Boolean(pasteTarget),
    hasFileImportModal: Boolean(fileImportTarget),
    hasExportModal: exportModalOpen,
    hasExtensionsModal: extensionsModalOpen,
    hasReferenceModal: referenceModalMode !== 'closed',
    onCloseTopModal: () => {
      if (pasteTarget) setPasteTarget(null)
      else if (fileImportTarget) {
        setFileImportTarget(null)
        setDroppedImportFile(null)
      } else if (exportModalOpen) setExportModalOpen(false)
      else if (extensionsModalOpen) setExtensionsModalOpen(false)
      else if (referenceModalMode !== 'closed') setReferenceModalMode('closed')
    },
    onToggleReferenceModal: () =>
      setReferenceModalMode((m) => (m === 'closed' ? 'guide' : 'closed')),
    onSaveToLedger: triggerSaveToLedger,
    onOpenDisputeExport: () => setExportModalOpen(true),
    onSwitchView: setActiveView,
    onDropSupportedFile: (file) => {
      setDroppedImportFile(file)
      setFileImportTarget(activeView === 'soa' ? 'soa' : 'bill')
    },
  })

  const loadingFallback = (
    <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-xs text-slate-500 shadow-2xs">
      {locale === 'zh' ? '正在加载本地工作台模块...' : 'Loading local workspace module...'}
    </div>
  )

  return (
    <div className="min-h-screen bg-[#f5f6f8] text-zinc-950">
      <TopBar
        locale={locale}
        activeView={activeView}
        ledgerCount={ledger.ledgerRecords.length}
        customRuleCount={gov.customRuleBadgeCount}
        justSaved={ledger.justSaved}
        onSwitchView={setActiveView}
        onSaveToLedger={triggerSaveToLedger}
        onOpenDisputeExport={() => setExportModalOpen(true)}
        onOpenExtensions={() => {
          setExtensionsInitialTab('engine')
          setExtensionsModalOpen(true)
        }}
        onOpenReference={() => setReferenceModalMode('guide')}
        onToggleLocale={() =>
          setLocale((prev) => {
            const next: Locale = prev === 'zh' ? 'en' : 'zh'
            saveLocalePreference(next)
            return next
          })
        }
      />

      <main className="no-print mx-auto max-w-[1440px] space-y-3.5 px-4 py-4 sm:px-6">
        {gov.pendingSharedRules && (
          <SharedRulesBanner
            locale={locale}
            pendingSharedRules={gov.pendingSharedRules}
            onApply={gov.handleApplySharedRules}
            onDismiss={gov.clearShareHash}
          />
        )}

        {activeView === 'audit' && (
          <>
            {session.pendingDraft && (
              <WorkspaceDraftBanner
                locale={locale}
                draft={session.pendingDraft}
                onRestore={session.handleRestoreDraft}
                onDiscard={session.handleDiscardDraft}
              />
            )}

            <DemoBar
              locale={locale}
              scenarios={DEMO_SCENARIO_CATALOG}
              activeScenarioId={session.activeScenarioId}
              onSelectScenario={session.handleSelectScenario}
              onResetBlank={session.handleResetBlank}
            />

            <KpiSummaryStrip
              locale={locale}
              report={session.report}
              shipment={session.shipment}
              billItems={session.billItems}
              waivedCount={session.resolvedAudit.waivedCount}
              waivedAmountMinor={session.resolvedAudit.waivedAmountMinor}
            />

            <ShipmentContextPanel
              locale={locale}
              shipment={session.shipment}
              billItems={session.billItems}
              rulesPack={gov.activeRulesPack}
              onChange={session.handleShipmentChange}
            />

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
              <div className="xl:col-span-8">
                <BillEditorTable
                  locale={locale}
                  activeTab={session.editorTab}
                  onTabChange={session.setEditorTab}
                  shipment={session.shipment}
                  billItems={session.billItems}
                  quoteItems={session.quoteItems}
                  report={session.report}
                  selectedLineId={session.selectedLineId}
                  onSelectLine={session.setSelectedLineId}
                  onChangeBillItems={session.handleChangeBillItems}
                  onChangeQuoteItems={session.handleChangeQuoteItems}
                  onOpenPasteModal={setPasteTarget}
                  onOpenFileModal={setFileImportTarget}
                  rulesPack={gov.activeRulesPack}
                  contractRateCards={gov.contractRateCards}
                  onSaveAsRateCard={(name, items) =>
                    gov.handleSaveContractRateCard(name, items, session.shipment)
                  }
                  onQuickBlockLine={gov.handleQuickBlockLine}
                  onLearnChargeAlias={gov.handleLearnChargeAlias}
                  revisionBaseline={session.revisionBaseline}
                  ledgerRecords={ledger.ledgerRecords}
                  onLockCurrentAsBaseline={session.handleLockCurrentAsRevisionBaseline}
                  onSelectLedgerAsBaseline={session.handleSelectLedgerAsRevisionBaseline}
                  onLoadDemoBaitAndSwitch={session.handleLoadDemoBaitAndSwitch}
                  onClearRevisionBaseline={() => session.setRevisionBaseline(null)}
                />
              </div>

              <div className="xl:col-span-4">
                <FindingsInspector
                  locale={locale}
                  report={session.rawReport}
                  shipment={session.shipment}
                  billItems={session.billItems}
                  selectedLineId={session.selectedLineId}
                  onClearSelectedLine={() => session.setSelectedLineId(null)}
                  findingDecisions={session.findingDecisions}
                  waivedCount={session.resolvedAudit.waivedCount}
                  pendingEvidenceCount={session.resolvedAudit.pendingEvidenceCount}
                  waivedAmountMinor={session.resolvedAudit.waivedAmountMinor}
                  onUpdateDecision={session.handleUpdateFindingDecision}
                  onResetDecisions={() => session.setFindingDecisions({})}
                  onLocateLine={session.handleLocateLine}
                  onApplyQuickFix={session.handleApplyQuickFix}
                  onApplyAllQuickFixes={session.handleApplyAllQuickFixes}
                  canUndoFix={Boolean(session.quickFixUndoBillItems)}
                  onUndoFix={session.handleUndoQuickFix}
                  r8Bypassed={session.bypassSingleBillR8}
                  r8HasHistoricalMatch={ledger.r8HasHistoricalMatch}
                  onToggleR8Bypass={() => session.setBypassSingleBillR8((v) => !v)}
                  ddResult={session.hasLinkedDD ? session.ddResult : null}
                  onOpenDDWorkbench={() => setActiveView('dd')}
                  activePolicyCount={gov.activePolicyCount}
                  onOpenPolicies={() => {
                    setExtensionsInitialTab('policies')
                    setExtensionsModalOpen(true)
                  }}
                  disabledRuleIds={gov.ruleConfig.disabledRuleIds}
                  customThresholdCount={gov.customThresholdCount}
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
          <Suspense fallback={loadingFallback}>
            {activeView === 'soa' && (
              <SoaBatchView
                locale={locale}
                forwarderName={session.soaForwarder}
                defaultShipment={session.soaDefaultShipment}
                billItems={session.soaItems}
                perBlOverrides={session.soaOverrides}
                priorLedgerRefs={ledger.priorLedgerRefs}
                contractRateCards={gov.contractRateCards}
                customPolicies={gov.customPolicies}
                ruleConfig={gov.ruleConfig}
                rulesPack={gov.activeRulesPack}
                onLoadDemo={() => void session.loadSoaDemo()}
                onOpenImportModal={() => setFileImportTarget('soa')}
                onDrillIntoShipment={session.handleDrillIntoSoaShipment}
                onArchiveAllToLedger={(items) =>
                  ledger.archiveSoaToLedger(items, session.soaForwarder)
                }
              />
            )}

            {activeView === 'compare' && (
              <QuoteCompareView
                locale={locale}
                shipment={session.compareShipment}
                offers={session.compareOffers}
                rulesPack={gov.activeRulesPack}
                onChangeShipment={session.setCompareShipment}
                onChangeOffers={session.setCompareOffers}
                onLoadDemo={() => void session.loadCompareDemo()}
                onLockWinnerAsBaseline={session.handleLockWinnerAsBaseline}
                onSaveAsContractCard={(fwd, items, rfq) =>
                  gov.handleSaveContractRateCard(
                    `${fwd} · ${rfq.originPortCode || 'ANY'} ${rfq.transportMode === 'FCL' ? (rfq.containerSize ?? '40HQ') : rfq.transportMode}`,
                    items,
                    { ...rfq, forwarderName: fwd },
                  )
                }
              />
            )}

            {activeView === 'dd' &&
              (session.ddInput ? (
                <DDWorkbench
                  locale={locale}
                  activeTemplateId={session.ddTemplateId}
                  input={session.ddInput}
                  rulesPack={gov.activeRulesPack}
                  shipmentRef={session.shipment.shipmentRef}
                  onChange={(next, nextTplId) => {
                    session.setDdInput(next)
                    session.setHasLinkedDD(true)
                    if (nextTplId !== undefined) session.setDdTemplateId(nextTplId)
                  }}
                  onSyncToSingleBill={session.handleSyncDDToSingleBill}
                />
              ) : (
                loadingFallback
              ))}

            {activeView === 'ledger' && (
              <LedgerView
                locale={locale}
                records={ledger.ledgerRecords}
                onReopenRecord={session.handleReopenRecord}
                onUpdateStatus={(id, st) => void ledger.handleUpdateLedgerStatus(id, st)}
                onUpdateSettlement={(id, patch) =>
                  void ledger.handleUpdateLedgerSettlement(id, patch)
                }
                onDeleteRecord={(id) => void ledger.handleDeleteRecord(id)}
                onClearAll={() => void ledger.handleClearLedger()}
                onRestoreBackup={ledger.handleRestoreLedger}
              />
            )}
          </Suspense>
        )}
      </main>

      <WorkspaceFooter locale={locale} onOpenDisclaimer={() => setReferenceModalMode('disclaimer')} />

      <Suspense fallback={null}>
        {pasteTarget && (
          <TextPasteModal
            locale={locale}
            target={pasteTarget}
            shipment={session.shipment}
            onApply={(drafts, mode) => {
              session.applyPasteDrafts(pasteTarget, drafts, mode)
              setPasteTarget(null)
            }}
            onClose={() => setPasteTarget(null)}
          />
        )}

        {fileImportTarget && (
          <FileImportModal
            locale={locale}
            target={fileImportTarget}
            shipment={fileImportTarget === 'soa' ? session.soaDefaultShipment : session.shipment}
            rulesPack={gov.activeRulesPack}
            initialFile={droppedImportFile}
            onApply={(bills, quotes, mode, meta) => {
              session.applyFileImport(fileImportTarget, bills, quotes, mode, meta)
              setFileImportTarget(null)
              setDroppedImportFile(null)
            }}
            onClose={() => {
              setFileImportTarget(null)
              setDroppedImportFile(null)
            }}
          />
        )}

        {exportModalOpen && (
          <DisputeExportModal
            locale={locale}
            shipment={session.shipment}
            billItems={session.billItems}
            report={session.report}
            waivedFindings={session.resolvedAudit.waivedFindings}
            ddInput={session.ddInput ?? undefined}
            ddResult={session.ddResult}
            defaultIncludeDD={activeView === 'dd' || session.hasLinkedDD}
            onClose={() => setExportModalOpen(false)}
          />
        )}

        {extensionsModalOpen && (
          <SettingsAndExtensionsModal
            locale={locale}
            initialTab={extensionsInitialTab}
            activeRulesPack={gov.activeRulesPack}
            customOverrides={gov.customRuleOverrides}
            contractRateCards={gov.contractRateCards}
            customPolicies={gov.customPolicies}
            ruleConfig={gov.ruleConfig}
            currentReport={session.rawReport}
            shipment={session.shipment}
            onToggleRule={gov.handleToggleRuleEnabled}
            onUpdateRuleThreshold={gov.handleUpdateRuleThreshold}
            onResetRuleConfig={gov.handleResetRuleConfig}
            onRemoveLearnedAlias={gov.handleRemoveLearnedAlias}
            onApplyRuleOverride={gov.handleApplyRuleOverride}
            onResetRuleOverride={gov.handleResetRuleOverride}
            onUpsertRateCard={gov.handleUpsertRateCard}
            onDeleteRateCard={gov.handleDeleteRateCard}
            onResetRateCards={gov.handleResetRateCards}
            onUpsertPolicy={gov.handleUpsertPolicy}
            onTogglePolicy={gov.handleTogglePolicy}
            onDeletePolicy={gov.handleDeletePolicy}
            onResetPolicies={gov.handleResetPolicies}
            onRestoreWorkspace={gov.handleRestoreWorkspace}
            onApplyAiDrafts={(drafts, mode) => {
              session.applyAiDrafts(drafts, mode)
              setExtensionsModalOpen(false)
            }}
            onClose={() => setExtensionsModalOpen(false)}
          />
        )}

        {referenceModalMode !== 'closed' && (
          <AuditReferenceModal
            locale={locale}
            focusDisclaimer={referenceModalMode === 'disclaimer'}
            onClose={() => setReferenceModalMode('closed')}
          />
        )}
      </Suspense>

      <WorkspaceOverlays
        locale={locale}
        toastMsg={toastMsg}
        globalFileDragging={globalFileDragging}
      />
    </div>
  )
}
