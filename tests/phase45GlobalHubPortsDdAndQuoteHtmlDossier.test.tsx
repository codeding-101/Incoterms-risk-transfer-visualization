import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { buildDDInputFromTemplate } from '@/domain/dd/ddTemplates'
import { compareForwarderQuotes } from '@/domain/quote/quoteComparator'
import { buildQuoteCompareHtmlReport } from '@/domain/quote/quoteHtmlReportExporter'
import { DEFAULT_RULES_PACK } from '@/rules'
import { validateRulePackJson } from '@/rules/rulePackValidator'
import { QuoteCompareView } from '@/ui/components/quote/QuoteCompareView'

describe('Phase 45 (v4.8.0): 4 Global Hub Ports/D&D Templates & Offline HTML5 Quote Award Dossier', () => {
  it('validates 23 global port benchmarks (incl. AEJEA/CAVAN/MXZLO/JPTYO) and runs buyer R6 benchmark checks', () => {
    const portValidation = validateRulePackJson(
      'portBenchmarks',
      DEFAULT_RULES_PACK.portBenchmarks,
      DEFAULT_RULES_PACK,
    )
    expect(portValidation.valid).toBe(true)
    expect(Object.keys(DEFAULT_RULES_PACK.portBenchmarks.ports)).toHaveLength(23)

    for (const code of ['AEJEA', 'CAVAN', 'MXZLO', 'JPTYO'] as const) {
      const entry = DEFAULT_RULES_PACK.portBenchmarks.ports[code]
      expect(entry).toBeDefined()
      expect(entry?.role).toBe('destination')
    }

    // Buyer import R6 benchmark check on Tokyo (JPTYO) in zero-decimal JPY: DTHC 110,000 > 76,000 ceiling
    const tokyoReport = runFreightAudit({
      shipment: {
        shipmentRef: 'JP-TYO-IMP-01',
        incoterm: 'CIF',
        userRole: 'buyer',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        destinationPortCode: 'JPTYO',
        destinationRegion: 'JAPAN',
        settlementCurrency: 'JPY',
        benchmarkFxRates: { USD: 152 },
        fxMarkupThresholdBps: 150,
      },
      billItems: [
        {
          id: 'jp-dthc',
          rawName: 'DTHC Destination Terminal Handling',
          currency: 'JPY',
          unit: 'per_container',
          quantity: 1,
          unitPrice: 110000,
          billedAmount: 110000,
        },
      ],
    })
    expect(
      tokyoReport.findings.some((f) => f.ruleId === 'R6_INCOTERM_BENCHMARK'),
    ).toBe(true)

    // Buyer import R6 benchmark check on Dubai Jebel Ali (AEJEA) in USD: DTHC $650 > $465 ceiling
    const dubaiReport = runFreightAudit({
      shipment: {
        shipmentRef: 'AE-JEA-IMP-01',
        incoterm: 'CIF',
        userRole: 'buyer',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        destinationPortCode: 'AEJEA',
        destinationRegion: 'MIDDLE_EAST',
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
        fxMarkupThresholdBps: 150,
      },
      billItems: [
        {
          id: 'ae-dthc',
          rawName: 'DTHC',
          currency: 'USD',
          unit: 'per_container',
          quantity: 1,
          unitPrice: 650,
          billedAmount: 650,
        },
      ],
    })
    expect(
      dubaiReport.findings.some((f) => f.ruleId === 'R6_INCOTERM_BENCHMARK'),
    ).toBe(true)
  })

  it('validates 16 global D&D templates & 2026-2027 holiday calendars and computes Tokyo JPY working-day Golden Week skips', () => {
    const ddValidation = validateRulePackJson(
      'ddTariffs',
      DEFAULT_RULES_PACK.ddTariffs,
      DEFAULT_RULES_PACK,
    )
    expect(ddValidation.valid).toBe(true)
    expect(DEFAULT_RULES_PACK.ddTariffs.templates).toHaveLength(16)

    for (const presetId of [
      'AE_PORT_2026',
      'AE_PORT_2027',
      'CA_PORT_2026',
      'CA_PORT_2027',
      'MX_PORT_2026',
      'MX_PORT_2027',
      'JP_PORT_2026',
      'JP_PORT_2027',
    ]) {
      expect(DEFAULT_RULES_PACK.ddTariffs.holidayPresets[presetId]?.dates.length).toBeGreaterThanOrEqual(7)
    }

    const jptyoTpl = DEFAULT_RULES_PACK.ddTariffs.templates.find(
      (t) => t.id === 'JPTYO_IMPORT_40HQ_COMBINED',
    )!
    expect(jptyoTpl).toBeDefined()

    // Discharge 2026-05-01 across Japan Golden Week (2026-05-03..05 + weekends) with 6 working free days
    const jpInput = buildDDInputFromTemplate(
      jptyoTpl,
      {
        dischargeDate: '2026-05-01',
        gateOutFullDate: '2026-05-08',
        emptyReturnDate: '2026-05-16',
        billedAmount: 60000,
      },
      DEFAULT_RULES_PACK,
    )
    const jpCalc = calculateDD(jpInput)
    expect(jpCalc.currency).toBe('JPY')
    expect(jpCalc.days.some((d) => d.date === '2026-05-04' && d.isHoliday)).toBe(true)
    expect(jpCalc.auditedTotalMinor).toBeGreaterThan(0)
    expect(jpCalc.overchargeVsBilledMinor).toBeGreaterThan(0)
  })

  it('generates XSS-hardened offline HTML5 Quote Comparison & Award Dossiers (zh & en) and renders Export HTML button', () => {
    const offers = QUOTE_COMPARE_DEMO.offers.map((o, i) =>
      i === 0 ? { ...o, forwarderName: `${o.forwarderName} <script>alert(1)</script>` } : o,
    )
    const compared = compareForwarderQuotes({
      shipment: QUOTE_COMPARE_DEMO.shipment,
      offers,
      rulesPack: DEFAULT_RULES_PACK,
    })

    for (const locale of ['zh', 'en'] as const) {
      const html = buildQuoteCompareHtmlReport({
        result: compared,
        shipment: QUOTE_COMPARE_DEMO.shipment,
        locale,
        generatedDate: '2026-12-29',
      })
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(html).not.toContain('<script>alert(1)</script>')
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(html).toContain('SHA-256:')
      expect(html).toContain(locale === 'zh' ? '推荐定标 #1' : 'RECOMMENDED #1')
      expect(html).toContain(locale === 'zh' ? '低价漏项陷阱' : 'LOW-BALL BAIT')
      expect(html).toContain(locale === 'zh' ? '财务/管理层定标核准' : 'Approved By (Finance / GM)')

      const viewHtml = renderToStaticMarkup(
        <QuoteCompareView
          locale={locale}
          shipment={QUOTE_COMPARE_DEMO.shipment}
          offers={QUOTE_COMPARE_DEMO.offers}
          rulesPack={DEFAULT_RULES_PACK}
          onChangeShipment={() => {}}
          onChangeOffers={() => {}}
          onLoadDemo={() => {}}
          onLockWinnerAsBaseline={() => {}}
        />,
      )
      expect(viewHtml).toContain(locale === 'zh' ? '导出离线 HTML' : 'Export HTML')
    }
  })
})
