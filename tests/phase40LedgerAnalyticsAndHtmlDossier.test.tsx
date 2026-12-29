import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DEFAULT_RULES_PACK } from '@/rules'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { computeLedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  buildSingleBillHtmlReport,
  buildSoaBatchHtmlReport,
  escapeHtml,
} from '@/domain/audit/htmlReportExporter'
import { buildSampleDualCurrencyXlsxBlob, buildSampleSoaXlsxBlob } from '@/importers/sampleFiles'
import { createLedgerRecord } from '@/storage/auditLedger'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import { DisputeExportModal } from '@/ui/components/DisputeExportModal'
import { LedgerAnalyticsCharts } from '@/ui/components/ledger/LedgerAnalyticsCharts'
import { SoaBatchView } from '@/ui/components/soa/SoaBatchView'

describe('Phase 40 (v4.3.0): Ledger Rule-Savings Pareto / Lane Benchmarks & Standalone Offline HTML5 Dossier', () => {
  it('computes R1–R18 rule savings Pareto, normalized lane unit-cost benchmarks, and outlier counts deterministically', () => {
    // Empty guard
    const empty = computeLedgerVisualAnalytics([])
    expect(empty.totalShipments).toBe(0)
    expect(empty.ruleSavingsPareto).toEqual([])
    expect(empty.laneBenchmarks).toEqual([])

    const demo1 = DEMO_SCENARIOS[0]! // FOB Shenzhen LCL
    const demo2 = DEMO_SCENARIOS[1]! // CIF Ningbo 3x40HQ
    const demo5 = DEMO_SCENARIOS[4]! // AIR

    const r1 = runFreightAudit({ shipment: demo1.shipment, billItems: demo1.billItems, quoteItems: demo1.quoteItems })
    const r2 = runFreightAudit({ shipment: demo2.shipment, billItems: demo2.billItems, quoteItems: demo2.quoteItems })
    const r5 = runFreightAudit({ shipment: demo5.shipment, billItems: demo5.billItems, quoteItems: demo5.quoteItems })

    const rec1 = createLedgerRecord({ shipment: demo1.shipment, billItems: demo1.billItems, quoteItems: demo1.quoteItems, report: r1 })
    const rec2a = createLedgerRecord({ shipment: { ...demo2.shipment, shipmentDate: '2026-05-05' }, billItems: demo2.billItems, quoteItems: demo2.quoteItems, report: r2 })
    // Add two more FCL CNNGB->US_WEST records: one normal and one +50% outlier to test outlier detection
    const rec2b = {
      ...rec2a,
      id: 'rec-2b',
      savedAt: '2026-05-12T10:00:00Z',
      shipmentRef: 'NGB-USWC-20260512',
      disputeStatus: 'recovered' as const,
      actualRecoveredMinor: rec2a.totalHardDisputedMinor,
    }
    const rec2Outlier = {
      ...rec2a,
      id: 'rec-2c-outlier',
      savedAt: '2026-06-08T10:00:00Z',
      shipmentRef: 'NGB-USWC-20260608',
      shipment: { ...demo2.shipment, shipmentDate: '2026-06-08' },
      auditedPayableMinor: Math.round(rec2a.auditedPayableMinor * 1.45),
    }
    const rec5 = createLedgerRecord({ shipment: demo5.shipment, billItems: demo5.billItems, quoteItems: demo5.quoteItems, report: r5 })

    const visual = computeLedgerVisualAnalytics([rec1, rec2a, rec2b, rec2Outlier, rec5])
    expect(visual.primaryCurrency).toBe('CNY')
    expect(visual.totalShipments).toBe(5)
    expect(visual.ruleSavingsPareto.length).toBeGreaterThanOrEqual(3)
    // Sorted descending by disputed savings
    for (let i = 1; i < visual.ruleSavingsPareto.length; i++) {
      expect(visual.ruleSavingsPareto[i - 1]!.totalDisputedMinor).toBeGreaterThanOrEqual(
        visual.ruleSavingsPareto[i]!.totalDisputedMinor,
      )
    }

    const fclLane = visual.laneBenchmarks.find(
      (l) => l.originPortCode === 'CNNGB' && l.transportMode === 'FCL',
    )!
    expect(fclLane).toBeDefined()
    expect(fclLane.shipmentCount).toBe(3)
    expect(fclLane.unitLabel).toBe('/40HQ')
    expect(fclLane.outlierCount).toBe(1)
    expect(fclLane.minUnitCostMinor).toBeLessThanOrEqual(fclLane.medianUnitCostMinor)
    expect(fclLane.medianUnitCostMinor).toBeLessThanOrEqual(fclLane.maxUnitCostMinor)

    expect(visual.laneBenchmarks.some((l) => l.unitLabel === '/CBM')).toBe(true)
    expect(visual.laneBenchmarks.some((l) => l.unitLabel === '/KG')).toBe(true)
    expect(visual.monthlySeries.length).toBeGreaterThanOrEqual(2)
    expect(visual.monthlySeries.some((m) => m.realizedRecoveredMinor > 0)).toBe(true)
    expect(visual.evidenceStamp.shortCode).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    )

    // Bilingual SSR of LedgerAnalyticsCharts
    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <LedgerAnalyticsCharts locale={locale} analytics={visual} />,
      )
      expect(html).toContain(visual.evidenceStamp.shortCode)
      expect(html).toContain('CNNGB')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })

  it('generates XSS-hardened standalone HTML5 Single-Bill & Monthly SOA audit dossiers with Treasury & GL tables', () => {
    expect(escapeHtml(`<script>alert("x&'y")</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;',
    )

    const demo2 = DEMO_SCENARIOS[1]!
    const xssShipment = {
      ...demo2.shipment,
      shipmentRef: 'BL-<script>alert(1)</script>',
      forwarderName: 'Evil <img src=x onerror=alert(1)> Freight',
    }
    const xssItems = demo2.billItems.map((b, idx) =>
      idx === 0 ? { ...b, rawName: 'Ocean Freight <script>pwn()</script>' } : b,
    )
    const report = runFreightAudit({
      shipment: xssShipment,
      billItems: xssItems,
      quoteItems: demo2.quoteItems,
    })

    const htmlZh = buildSingleBillHtmlReport({
      shipment: xssShipment,
      billItems: xssItems,
      report,
      locale: 'zh',
      glStandard: 'CAS_CN',
      companyName: 'Ningbo Export <Co.>',
      generatedDate: '2026-12-29',
    })
    expect(htmlZh.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(htmlZh).toContain('@media print')
    expect(htmlZh).toContain('SHA-256:')
    expect(htmlZh).toContain('6601.01')
    expect(htmlZh).toContain('2202.01')
    // Zero raw XSS tags anywhere in the document!
    expect(htmlZh).not.toContain('<script>')
    expect(htmlZh).not.toContain('<img src=x')
    expect(htmlZh).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')

    const htmlEn = buildSingleBillHtmlReport({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      report,
      locale: 'en',
      glStandard: 'IFRS_GAAP',
    })
    expect(htmlEn).toContain('International Freight Bill Audit &amp; Settlement Dossier')
    expect(htmlEn).toContain('6110')
    expect(htmlEn).toContain('2010')

    // Monthly SOA standalone HTML dossier
    const batch = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      contractRateCards: DEFAULT_CONTRACT_RATE_CARDS,
    })
    const soaHtml = buildSoaBatchHtmlReport({
      batch,
      forwarderName: MONTHLY_SOA_DEMO.forwarderName,
      locale: 'zh',
    })
    expect(soaHtml.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(soaHtml).toContain('PLF-260501')
    expect(soaHtml).toContain('SHA-256:')

    // Verify UI export buttons render cleanly in zh & en
    const NOOP = () => {}
    for (const locale of ['zh', 'en'] as const) {
      const expModal = renderToStaticMarkup(
        <DisputeExportModal
          locale={locale}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          report={report}
          defaultIncludeDD={false}
          onClose={NOOP}
        />,
      )
      expect(expModal).toContain(locale === 'zh' ? '导出离线 HTML' : 'Export Offline HTML')

      const soaView = renderToStaticMarkup(
        <SoaBatchView
          locale={locale}
          forwarderName={MONTHLY_SOA_DEMO.forwarderName}
          defaultShipment={MONTHLY_SOA_DEMO.defaultShipment}
          billItems={MONTHLY_SOA_DEMO.billItems}
          perBlOverrides={MONTHLY_SOA_DEMO.perBlOverrides}
          priorLedgerRefs={[]}
          contractRateCards={DEFAULT_CONTRACT_RATE_CARDS}
          rulesPack={DEFAULT_RULES_PACK}
          onLoadDemo={NOOP}
          onOpenImportModal={NOOP}
          onDrillIntoShipment={NOOP}
        />,
      )
      expect(soaView).toContain(locale === 'zh' ? '离线 HTML 报告' : 'Offline HTML')
    }
  })

  it('writes standalone HTML5 dossiers from headless CLI --html-out in both single-bill and --soa modes', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'freightlint-phase40-'))
    try {
      const singleXlsx = join(tempDir, 'single.xlsx')
      const singleHtmlOut = join(tempDir, 'single-dossier.html')
      await writeFile(
        singleXlsx,
        Buffer.from(await (await buildSampleDualCurrencyXlsxBlob()).arrayBuffer()),
      )

      const singleRes = await runCli([
        'audit',
        singleXlsx,
        '--port',
        'CNNGB',
        '--fx',
        'USD=7.15',
        '--html-out',
        singleHtmlOut,
        '--format',
        'json',
      ])
      expect(singleRes.exitCode).toBe(0)
      const singleJson = JSON.parse(singleRes.stdout)
      expect(singleJson.htmlReportFile).toBe(singleHtmlOut)
      const singleHtml = await readFile(singleHtmlOut, 'utf8')
      expect(singleHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(singleHtml).toContain('SHA-256:')

      const soaXlsx = join(tempDir, 'soa.xlsx')
      const soaHtmlOut = join(tempDir, 'soa-dossier.html')
      await writeFile(soaXlsx, Buffer.from(await (await buildSampleSoaXlsxBlob()).arrayBuffer()))

      const soaRes = await runCli([
        'audit',
        soaXlsx,
        '--soa',
        '--lang',
        'zh',
        '--html-out',
        soaHtmlOut,
      ])
      expect(soaRes.exitCode).toBe(0)
      expect(soaRes.stdout).toContain('Wrote offline HTML dossier:')
      const soaHtml = await readFile(soaHtmlOut, 'utf8')
      expect(soaHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(soaHtml).toContain('月结对账单 (SOA)')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})
