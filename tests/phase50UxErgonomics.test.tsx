import { afterEach, describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_SINGLE_BILL_DEMO } from '@/demos/defaultScenario'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { DEFAULT_RULES_PACK } from '@/rules'
import {
  clearWorkspaceDraft,
  loadSavedLocale,
  loadWorkspaceDraft,
  saveLocalePreference,
  saveWorkspaceDraft,
} from '@/storage/workspaceDraft'
import { AuditReferenceModal } from '@/ui/components/AuditReferenceModal'
import { BillEditorTable } from '@/ui/components/BillEditorTable'
import { DDConfigPanel } from '@/ui/components/dd/DDConfigPanel'
import { DisputeExportModal } from '@/ui/components/DisputeExportModal'
import {
  FindingsInspector,
  formatSingleFindingDisputeSnippet,
} from '@/ui/components/FindingsInspector'
import { LedgerRecordTable } from '@/ui/components/ledger/LedgerRecordTable'
import { SoaBatchView } from '@/ui/components/soa/SoaBatchView'
import { TextPasteModal } from '@/ui/components/TextPasteModal'
import { WorkspaceDraftBanner } from '@/ui/components/WorkspaceDraftBanner'
import { WorkspaceFooter } from '@/ui/components/WorkspaceFooter'

function installMockWindowStorage() {
  const store = new Map<string, string>()
  const mockWindow = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    },
  }
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  })
  return store
}

describe('Phase 50 — Operator UX Ergonomics Regression Suite', () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
  })

  it('persists workspace drafts and locale preference safely across SSR and localStorage', () => {
    // SSR (no window) stays deterministic
    expect(loadSavedLocale()).toBe('zh')
    expect(loadWorkspaceDraft()).toBeNull()

    installMockWindowStorage()

    // Locale preference round-trip
    expect(loadSavedLocale()).toBe('zh')
    saveLocalePreference('en')
    expect(loadSavedLocale()).toBe('en')
    saveLocalePreference('zh')
    expect(loadSavedLocale()).toBe('zh')

    // Draft round-trip
    const saved = saveWorkspaceDraft({
      shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
      billItems: DEFAULT_SINGLE_BILL_DEMO.billItems.slice(0, 2),
      quoteItems: DEFAULT_SINGLE_BILL_DEMO.quoteItems.slice(0, 1),
      findingDecisions: {
        'f-demo': { status: 'waive', note: 'Approved by Ops', decidedAt: '2026-04-09' },
      },
    })
    expect(saved).not.toBeNull()

    const loaded = loadWorkspaceDraft()
    expect(loaded?.shipment.shipmentRef).toBe(DEFAULT_SINGLE_BILL_DEMO.shipment.shipmentRef)
    expect(loaded?.billItems).toHaveLength(2)
    expect(loaded?.quoteItems).toHaveLength(1)
    expect(loaded?.findingDecisions['f-demo']?.status).toBe('waive')

    // Saving empty billItems auto-clears stale draft
    expect(
      saveWorkspaceDraft({
        shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
        billItems: [],
        quoteItems: [],
        findingDecisions: {},
      }),
    ).toBeNull()
    expect(loadWorkspaceDraft()).toBeNull()

    clearWorkspaceDraft()
    expect(loadWorkspaceDraft()).toBeNull()
  })

  it('renders WorkspaceDraftBanner cleanly in both ZH and EN', () => {
    const draft = {
      version: 1 as const,
      savedAt: '2026-04-09T08:30:00.000Z',
      shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
      billItems: DEFAULT_SINGLE_BILL_DEMO.billItems,
      quoteItems: DEFAULT_SINGLE_BILL_DEMO.quoteItems,
      findingDecisions: {},
    }
    const zhHtml = renderToStaticMarkup(
      <WorkspaceDraftBanner
        locale="zh"
        draft={draft}
        onRestore={() => {}}
        onDiscard={() => {}}
      />,
    )
    expect(zhHtml).toContain('检测到本机未归档草稿')
    expect(zhHtml).toContain('恢复草稿')
    expect(zhHtml).toContain('忽略并清除')

    const enHtml = renderToStaticMarkup(
      <WorkspaceDraftBanner
        locale="en"
        draft={draft}
        onRestore={() => {}}
        onDiscard={() => {}}
      />,
    )
    expect(enHtml).toContain('Unsaved Local Draft Found')
    expect(enHtml).toContain('Restore Draft')
    expect(enHtml).toContain('Discard')
  })

  it('formats 1-click single-finding dispute snippets and floats selected row findings to the top', () => {
    const report = runFreightAudit({
      shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
      billItems: DEFAULT_SINGLE_BILL_DEMO.billItems,
      quoteItems: DEFAULT_SINGLE_BILL_DEMO.quoteItems,
    })
    const docRow = DEFAULT_SINGLE_BILL_DEMO.billItems.find((b) => b.rawName.includes('DOC'))
    expect(docRow).toBeDefined()

    const docFinding = report.findings.find((f) => f.lineItemId === docRow!.id)
    expect(docFinding).toBeDefined()

    const snippetZh = formatSingleFindingDisputeSnippet(
      docFinding!,
      report.settlementCurrency,
      'zh',
      DEFAULT_SINGLE_BILL_DEMO.shipment.shipmentRef,
      docRow!.rawName,
    )
    expect(snippetZh).toContain(DEFAULT_SINGLE_BILL_DEMO.shipment.shipmentRef!)
    expect(snippetZh).toContain(docRow!.rawName)
    expect(snippetZh).toContain('核查说明：')

    const snippetEn = formatSingleFindingDisputeSnippet(
      docFinding!,
      report.settlementCurrency,
      'en',
      DEFAULT_SINGLE_BILL_DEMO.shipment.shipmentRef,
      docRow!.rawName,
    )
    expect(snippetEn).toContain('[Bill Audit')
    expect(snippetEn).toContain('Detail:')

    const inspectorZh = renderToStaticMarkup(
      <FindingsInspector
        locale="zh"
        report={report}
        shipment={DEFAULT_SINGLE_BILL_DEMO.shipment}
        billItems={DEFAULT_SINGLE_BILL_DEMO.billItems}
        selectedLineId={docRow!.id}
        onClearSelectedLine={() => {}}
        onLocateLine={() => {}}
      />,
    )
    expect(inspectorZh).toContain(`选中行：${docRow!.rawName}`)
    expect(inspectorZh).toContain('仅看该行')
    expect(inspectorZh).toContain('复制话术')

    // Verify selected row's finding is floated BEFORE a non-selected finding
    const otherFinding = report.findings.find(
      (f) => f.lineItemId !== docRow!.id && f.severity === 'error',
    )
    if (otherFinding) {
      const idxSelected = inspectorZh.indexOf(docFinding!.titleZh)
      const idxOther = inspectorZh.indexOf(otherFinding.titleZh)
      expect(idxSelected).toBeGreaterThan(-1)
      expect(idxOther).toBeGreaterThan(-1)
      expect(idxSelected).toBeLessThan(idxOther)
    }
  })

  it('renders BillEditorTable search filter and updated R1–R20 shortcuts guide', () => {
    const report = runFreightAudit({
      shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
      billItems: DEFAULT_SINGLE_BILL_DEMO.billItems,
      quoteItems: DEFAULT_SINGLE_BILL_DEMO.quoteItems,
    })
    const tableHtml = renderToStaticMarkup(
      <BillEditorTable
        locale="zh"
        activeTab="bill"
        onTabChange={() => {}}
        shipment={DEFAULT_SINGLE_BILL_DEMO.shipment}
        billItems={DEFAULT_SINGLE_BILL_DEMO.billItems}
        quoteItems={DEFAULT_SINGLE_BILL_DEMO.quoteItems}
        report={report}
        selectedLineId={null}
        onSelectLine={() => {}}
        onChangeBillItems={() => {}}
        onChangeQuoteItems={() => {}}
        onOpenPasteModal={() => {}}
        onOpenFileModal={() => {}}
      />,
    )
    expect(tableHtml).toContain('筛选费用名 / 科目...')
    expect(tableHtml).toContain(`合计 ${DEFAULT_SINGLE_BILL_DEMO.billItems.length} 项费用明细`)

    const refZh = renderToStaticMarkup(<AuditReferenceModal locale="zh" onClose={() => {}} />)
    expect(refZh).toContain('R1–R20')
    expect(refZh).toContain('Ctrl / ⌘ + S')
    expect(refZh).toContain('Alt + E')
    expect(refZh).toContain('免责声明与使用边界')
    expect(refZh).not.toContain('R1–R15')

    const footerZh = renderToStaticMarkup(
      <WorkspaceFooter locale="zh" onOpenDisclaimer={() => {}} />,
    )
    expect(footerZh).toContain('免责声明')
    expect(footerZh).toContain('完整免责与隐私条款')
    const footerEn = renderToStaticMarkup(
      <WorkspaceFooter locale="en" onOpenDisclaimer={() => {}} />,
    )
    expect(footerEn).toContain('Disclaimer:')
    expect(footerEn).toContain('Full Disclaimer &amp; Privacy')
  })

  it('renders quote quick-clone onboarding, TextPasteModal shortcut hint, and SSR-safe DisputeExportModal', () => {
    const report = runFreightAudit({
      shipment: DEFAULT_SINGLE_BILL_DEMO.shipment,
      billItems: DEFAULT_SINGLE_BILL_DEMO.billItems,
      quoteItems: [],
    })

    const quoteEmptyHtml = renderToStaticMarkup(
      <BillEditorTable
        locale="zh"
        activeTab="quote"
        onTabChange={() => {}}
        shipment={DEFAULT_SINGLE_BILL_DEMO.shipment}
        billItems={DEFAULT_SINGLE_BILL_DEMO.billItems}
        quoteItems={[]}
        report={report}
        selectedLineId={null}
        onSelectLine={() => {}}
        onChangeBillItems={() => {}}
        onChangeQuoteItems={() => {}}
        onOpenPasteModal={() => {}}
        onOpenFileModal={() => {}}
      />,
    )
    expect(quoteEmptyHtml).toContain(
      `从当前账单复制 (${DEFAULT_SINGLE_BILL_DEMO.billItems.length} 项) 作为报价初稿`,
    )

    const pasteHtml = renderToStaticMarkup(
      <TextPasteModal
        locale="zh"
        target="bill"
        shipment={DEFAULT_SINGLE_BILL_DEMO.shipment}
        onApply={() => {}}
        onClose={() => {}}
      />,
    )
    expect(pasteHtml).toContain('Ctrl / ⌘ + Enter')

    const exportHtml = renderToStaticMarkup(
      <DisputeExportModal
        locale="zh"
        shipment={DEFAULT_SINGLE_BILL_DEMO.shipment}
        billItems={DEFAULT_SINGLE_BILL_DEMO.billItems}
        report={report}
        defaultIncludeDD={false}
        onClose={() => {}}
      />,
    )
    expect(exportHtml).toContain('生成《物流费用核减异议单》')

    const soaHtml = renderToStaticMarkup(
      <SoaBatchView
        locale="zh"
        forwarderName={MONTHLY_SOA_DEMO.forwarderName}
        defaultShipment={MONTHLY_SOA_DEMO.defaultShipment}
        billItems={MONTHLY_SOA_DEMO.billItems}
        perBlOverrides={MONTHLY_SOA_DEMO.perBlOverrides}
        priorLedgerRefs={[]}
        contractRateCards={[]}
        rulesPack={DEFAULT_RULES_PACK}
        onLoadDemo={() => {}}
        onOpenImportModal={() => {}}
        onDrillIntoShipment={() => {}}
      />,
    )
    expect(soaHtml).toContain('筛选月结提单号')

    const ddConfigHtml = renderToStaticMarkup(
      <DDConfigPanel
        locale="zh"
        activeTemplateId={null}
        input={{
          mode: 'separate',
          dischargeDate: '2026-05-01',
          gateOutFullDate: '2026-05-08',
          emptyReturnDate: '2026-05-15',
          currency: 'USD',
          containerCount: 1,
          freeTimeDayType: 'working',
          chargeableDayType: 'calendar',
          startDayInclusive: false,
          demurrageSchedule: DEFAULT_RULES_PACK.ddTariffs.templates[0]!.demurrage,
          detentionSchedule: DEFAULT_RULES_PACK.ddTariffs.templates[0]!.detention,
          holidays: ['2026-05-01', '2026-05-25'],
        }}
        onSelectTemplate={() => {}}
        onChange={() => {}}
      />,
    )
    expect(ddConfigHtml).toContain('清空假日')

    const ledgerTableHtml = renderToStaticMarkup(
      <LedgerRecordTable
        locale="zh"
        records={[]}
        onReopenRecord={() => {}}
        onDeleteRecord={() => {}}
      />,
    )
    expect(ledgerTableHtml).toContain('搜索本地审计台账')
  })
})
