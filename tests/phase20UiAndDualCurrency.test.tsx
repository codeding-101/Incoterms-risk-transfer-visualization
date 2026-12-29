import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_RULES_PACK } from '@/rules'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { createLedgerRecord } from '@/storage/auditLedger'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import { DEFAULT_CUSTOM_POLICY_PRESETS } from '@/storage/customPolicies'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { extractDebitNoteMetadata } from '@/importers/debitNoteMetadata'
import { buildSampleDualCurrencyXlsxBlob } from '@/importers/sampleFiles'
import { App } from '@/App'
import { SoaBatchView } from '@/ui/components/soa/SoaBatchView'
import { SoaClaimPrintModal } from '@/ui/components/soa/SoaClaimPrintModal'
import { QuoteCompareView } from '@/ui/components/quote/QuoteCompareView'
import { DDWorkbench } from '@/ui/components/dd/DDWorkbench'
import { LedgerView } from '@/ui/components/ledger/LedgerView'
import { DisputeExportModal } from '@/ui/components/DisputeExportModal'
import { FileImportModal } from '@/ui/components/FileImportModal'
import { SettingsAndExtensionsModal } from '@/ui/components/SettingsAndExtensionsModal'
import { AuditReferenceModal } from '@/ui/components/AuditReferenceModal'

const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑/
const NOOP = () => {}

describe('Phase 20: Built-In Dual-Currency Sample Round-Trip & Full React UI Regression Suite', () => {
  it('round-trips built-in dual-currency sample .xlsx through ExcelJS, metadata extraction, mapping & R1-R14 audit', async () => {
    const blob = await buildSampleDualCurrencyXlsxBlob()
    expect(blob.size).toBeGreaterThan(3000)

    const buf = await blob.arrayBuffer()
    const sheets = await parseXlsxBuffer(buf)
    expect(sheets).toHaveLength(1)

    const mapping = detectColumnMapping(sheets[0]!)
    expect(mapping.headerRowIndex).toBe(2)
    expect(mapping.columns[3]).toBe('usdAmount')
    expect(mapping.columns[4]).toBe('cnyAmount')
    expect(mapping.columns[5]).toBe('billedFxRate')
    expect(mapping.columns[6]).toBe('billedSettlementAmount')

    const meta = extractDebitNoteMetadata(sheets[0]!, mapping.headerRowIndex)
    expect(meta.shipmentRef).toBe('COSU639199881')
    expect(meta.originPortCode).toBe('CNNGB')
    expect(meta.containerCount).toBe(2)
    expect(meta.containerSize).toBe('40HQ')
    expect(meta.incoterm).toBe('CIF')

    const mapped = applyColumnMapping(sheets[0]!, mapping, {
      shipment: {
        transportMode: 'FCL',
        containerCount: meta.containerCount ?? 2,
        settlementCurrency: 'CNY',
      },
    })
    expect(mapped.rows).toHaveLength(7)
    expect(mapped.skippedRows.filter((s) => s.reason === 'footer')).toHaveLength(3)
    expect(mapped.rows.find((r) => r.item.rawName.includes('冲红'))?.item.billedAmount).toBe(-1150)

    const report = runFreightAudit({
      shipment: {
        shipmentRef: meta.shipmentRef,
        incoterm: meta.incoterm ?? 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: meta.containerSize ?? '40HQ',
        containerCount: meta.containerCount ?? 2,
        blCount: 1,
        originPortCode: meta.originPortCode,
        destinationRegion: 'US_WEST',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
        fxMarkupThresholdBps: 150,
      },
      billItems: mapped.rows.map((r) => r.item),
    })

    // Catches R2 All-In LSS, R3 DOC per-container, R5 FX 7.45, R12 non-EU ETS carbon surcharge
    expect(report.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'R12_TRADE_LANE_GEO_AUDIT')).toBe(true)
    // THC original + THC credit reversal (-1150) + THC re-bill (+1150) MUST NOT falsely trigger R2 duplicate
    expect(
      report.findings.some(
        (f) => f.ruleId === 'R2_DUPLICATE' && f.detailZh.includes('THC'),
      ),
    ).toBe(false)
  })

  it('renders full <App /> cleanly with institutional ledger UI, exact Demo 2 metrics & zero banned slang', () => {
    const html = renderToStaticMarkup(<App />)
    expect(html).toContain('FreightLint')
    expect(html).toContain('v5.0')
    expect(html).toContain('CNY 68,181.75')
    expect(html).toContain('CNY 12,151.00')
    expect(html).toContain('CNY 56,030.75')
    expect(html).toContain('样本场景')
    expect(html).toContain('CIF 宁波整柜')
    expect(html).toContain('欧线附加费/拖查验')
    expect(html).toContain('跨境快递 DHL')
    expect(html).toContain('R14·红线')
    expect(html).toContain('R15·设备')
    expect(html).toContain('R16·暗涨')
    expect(html).toContain('R17·快铁')
    expect(html).toContain('R18·合规')
    expect(html).toContain('R19·附加费')
    expect(html).toContain('R20·拖查验')
    expect(html).not.toMatch(BANNED_SLANG_RE)
  })

  it('renders all secondary workbenches & modals cleanly in both zh and en locales without runtime errors or slang', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const singleReport = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      customPolicies: DEFAULT_CUSTOM_POLICY_PRESETS,
    })
    const ddInput = getDefaultDDInput()
    const ddResult = calculateDD(ddInput)
    const soaReport = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      contractRateCards: DEFAULT_CONTRACT_RATE_CARDS,
      customPolicies: DEFAULT_CUSTOM_POLICY_PRESETS,
      rulesPack: DEFAULT_RULES_PACK,
    })
    // Contract rate card ("Ocean Freight All-In") matches billed "Ocean Freight" without false R4 unquoted error
    const bl1 = soaReport.shipments.find((s) => s.blNo === 'PLF-260501')!
    expect(bl1.hasIssues).toBe(false)
    expect(bl1.report.totalHardDisputedMinor).toBe(0)
    const bl2 = soaReport.shipments.find((s) => s.blNo === 'PLF-260502')!
    expect(bl2.report.findings.some((f) => f.id === 'R4_UNQUOTED_soa-4')).toBe(false)
    expect(bl2.report.auditedPayableMinor).toBeGreaterThan(0)
    expect(soaReport.auditedPayableMinor).toBeGreaterThan(0)

    const ledgerRecord = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: singleReport,
      ddInput,
      ddResult,
    })

    for (const locale of ['zh', 'en'] as const) {
      const soaHtml = renderToStaticMarkup(
        <SoaBatchView
          locale={locale}
          forwarderName={MONTHLY_SOA_DEMO.forwarderName}
          defaultShipment={MONTHLY_SOA_DEMO.defaultShipment}
          billItems={MONTHLY_SOA_DEMO.billItems}
          perBlOverrides={MONTHLY_SOA_DEMO.perBlOverrides}
          priorLedgerRefs={[]}
          contractRateCards={DEFAULT_CONTRACT_RATE_CARDS}
          customPolicies={DEFAULT_CUSTOM_POLICY_PRESETS}
          rulesPack={DEFAULT_RULES_PACK}
          onLoadDemo={NOOP}
          onOpenImportModal={NOOP}
          onDrillIntoShipment={NOOP}
        />,
      )
      expect(soaHtml).toContain('NGB-USWC-20260509')
      expect(soaHtml).toContain(locale === 'zh' ? '打印 A4 月结函' : 'Print A4 Letter')
      expect(soaHtml).not.toMatch(BANNED_SLANG_RE)

      const soaPrintHtml = renderToStaticMarkup(
        <SoaClaimPrintModal
          locale={locale}
          forwarderName={MONTHLY_SOA_DEMO.forwarderName}
          batchReport={soaReport}
          onClose={NOOP}
        />,
      )
      expect(soaPrintHtml).toContain(
        locale === 'zh' ? '月结对账单 (SOA) 核减异议汇总确认函' : 'MONTHLY STATEMENT OF ACCOUNT (SOA)',
      )
      expect(soaPrintHtml).not.toMatch(BANNED_SLANG_RE)

      const quoteHtml = renderToStaticMarkup(
        <QuoteCompareView
          locale={locale}
          shipment={QUOTE_COMPARE_DEMO.shipment}
          offers={QUOTE_COMPARE_DEMO.offers}
          rulesPack={DEFAULT_RULES_PACK}
          onChangeShipment={NOOP}
          onChangeOffers={NOOP}
          onLoadDemo={NOOP}
          onLockWinnerAsBaseline={NOOP}
        />,
      )
      expect(quoteHtml).toContain(locale === 'zh' ? '#1 综合底价最优' : '#1 True Lowest')
      expect(quoteHtml).toContain(locale === 'zh' ? '低报价漏项风险' : 'Omission Risk')
      expect(quoteHtml).not.toMatch(BANNED_SLANG_RE)

      const ddHtml = renderToStaticMarkup(
        <DDWorkbench
          locale={locale}
          activeTemplateId="USLAX_IMPORT_40HQ_SEPARATE"
          input={ddInput}
          rulesPack={DEFAULT_RULES_PACK}
          onChange={NOOP}
        />,
      )
      expect(ddHtml).toContain('USD 2,200.00')
      expect(ddHtml).toContain(DEFAULT_RULES_PACK.ddTariffs.updatedAt)
      expect(ddHtml).not.toMatch(BANNED_SLANG_RE)

      const ledgerPopulatedHtml = renderToStaticMarkup(
        <LedgerView
          locale={locale}
          records={[ledgerRecord]}
          onReopenRecord={NOOP}
          onDeleteRecord={NOOP}
          onClearAll={NOOP}
          onRestoreBackup={async () => {}}
        />,
      )
      expect(ledgerPopulatedHtml).toContain(
        locale === 'zh' ? '货代合规评分卡' : 'Forwarder Compliance Scorecard',
      )
      expect(ledgerPopulatedHtml).not.toMatch(BANNED_SLANG_RE)

      const ledgerEmptyHtml = renderToStaticMarkup(
        <LedgerView
          locale={locale}
          records={[]}
          onReopenRecord={NOOP}
          onDeleteRecord={NOOP}
          onClearAll={NOOP}
          onRestoreBackup={async () => {}}
        />,
      )
      expect(ledgerEmptyHtml).not.toMatch(BANNED_SLANG_RE)

      const exportModalHtml = renderToStaticMarkup(
        <DisputeExportModal
          locale={locale}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          report={singleReport}
          ddInput={ddInput}
          ddResult={ddResult}
          defaultIncludeDD
          onClose={NOOP}
        />,
      )
      expect(exportModalHtml).toContain('Credit Note')
      expect(exportModalHtml).not.toMatch(BANNED_SLANG_RE)

      const importModalHtml = renderToStaticMarkup(
        <FileImportModal
          locale={locale}
          target="bill"
          shipment={demo2.shipment}
          rulesPack={DEFAULT_RULES_PACK}
          onApply={NOOP}
          onClose={NOOP}
        />,
      )
      expect(importModalHtml).toContain(
        locale === 'zh' ? '双币种示例 (USD+RMB)' : 'Dual-CCY (USD+RMB)',
      )
      expect(importModalHtml).not.toMatch(BANNED_SLANG_RE)

      const settingsModalHtml = renderToStaticMarkup(
        <SettingsAndExtensionsModal
          locale={locale}
          activeRulesPack={DEFAULT_RULES_PACK}
          customOverrides={{}}
          contractRateCards={DEFAULT_CONTRACT_RATE_CARDS}
          customPolicies={DEFAULT_CUSTOM_POLICY_PRESETS}
          shipment={demo2.shipment}
          onApplyRuleOverride={NOOP}
          onResetRuleOverride={NOOP}
          onApplyAiDrafts={NOOP}
          onClose={NOOP}
        />,
      )
      expect(settingsModalHtml).toContain('2026-12-01')
      expect(settingsModalHtml).toContain(locale === 'zh' ? '基准有效' : 'Current')
      expect(settingsModalHtml).not.toMatch(BANNED_SLANG_RE)

      const refModalHtml = renderToStaticMarkup(
        <AuditReferenceModal locale={locale} onClose={NOOP} />,
      )
      expect(refModalHtml).toContain('R14')
      expect(refModalHtml).not.toMatch(BANNED_SLANG_RE)
    }
  })
})
