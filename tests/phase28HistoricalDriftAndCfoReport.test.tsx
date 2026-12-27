import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  buildExecutiveMarkdownBrief,
  computeSpendIntelligence,
} from '@/domain/analytics/spendIntelligence'
import {
  computeLedgerAnalytics,
  createLedgerRecord,
  ledgerRecordsToPriorRefs,
  type LedgerRecord,
} from '@/storage/auditLedger'
import { ExecutiveAuditReportModal } from '@/ui/components/ledger/ExecutiveAuditReportModal'
import { LedgerView } from '@/ui/components/ledger/LedgerView'

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'NGB-2026-NEW',
  forwarderName: 'Pacific Link Freight',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 2,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

function makeArchivedRecord(params: {
  ref: string
  savedAt: string
  forwarder?: string
  thcUnitPrice: number
  docUnitPrice: number
  oceanUsdUnitPrice: number
}): LedgerRecord {
  const shipment: ShipmentContext = {
    ...BASE_SHIPMENT,
    shipmentRef: params.ref,
    forwarderName: params.forwarder ?? 'Pacific Link Freight',
    shipmentDate: params.savedAt.slice(0, 10),
  }
  const billItems: BillLineItem[] = [
    {
      id: `${params.ref}-of`,
      rawName: 'Ocean Freight',
      currency: 'USD',
      unitPrice: params.oceanUsdUnitPrice,
      quantity: 2,
      unit: 'per_container',
      billedAmount: params.oceanUsdUnitPrice * 2,
      billedFxRate: 7.15,
    },
    {
      id: `${params.ref}-thc`,
      rawName: 'Origin THC',
      currency: 'CNY',
      unitPrice: params.thcUnitPrice,
      quantity: 2,
      unit: 'per_container',
      billedAmount: params.thcUnitPrice * 2,
    },
    {
      id: `${params.ref}-doc`,
      rawName: 'DOC Fee',
      currency: 'CNY',
      unitPrice: params.docUnitPrice,
      quantity: 1,
      unit: 'per_bl',
      billedAmount: params.docUnitPrice,
    },
  ]
  const report = runFreightAudit({ shipment, billItems })
  const rec = createLedgerRecord({
    shipment,
    billItems,
    quoteItems: [],
    report,
  })
  return { ...rec, savedAt: params.savedAt }
}

describe('Phase 28: Rule R16 Historical Price-Creep Firewall & CFO Spend Intelligence', () => {
  it('detects >=15% local charge creep and >=35% main freight spikes against local ledger median while preventing false positives', () => {
    const history: LedgerRecord[] = [
      makeArchivedRecord({
        ref: 'NGB-2026-01',
        savedAt: '2026-02-10T08:00:00Z',
        thcUnitPrice: 1100,
        docUnitPrice: 450,
        oceanUsdUnitPrice: 2000,
      }),
      makeArchivedRecord({
        ref: 'NGB-2026-02',
        savedAt: '2026-03-10T08:00:00Z',
        thcUnitPrice: 1150,
        docUnitPrice: 450,
        oceanUsdUnitPrice: 2100,
      }),
      makeArchivedRecord({
        ref: 'NGB-2026-03',
        savedAt: '2026-04-10T08:00:00Z',
        thcUnitPrice: 1200,
        docUnitPrice: 450,
        oceanUsdUnitPrice: 2050,
      }),
    ]
    const priorRefs = ledgerRecordsToPriorRefs(history)

    // New bill with:
    // - THC crept to CNY 1,380 (+20% vs median 1,150 -> triggers R16 warning!)
    // - DOC at CNY 480 (+6.7% -> below 15% threshold -> clean!)
    // - Ocean Freight at USD 2,900 (+41.5% vs median 2,050 -> triggers R16 main-carriage advisory!)
    // - Credit reversal line (-CNY 200) -> never false-positive!
    const currentItems: BillLineItem[] = [
      {
        id: 'new-of',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unitPrice: 2900,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 5800,
        billedFxRate: 7.15,
      },
      {
        id: 'new-thc',
        rawName: 'Origin THC',
        currency: 'CNY',
        unitPrice: 1380,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 2760,
      },
      {
        id: 'new-doc',
        rawName: 'DOC Fee',
        currency: 'CNY',
        unitPrice: 480,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 480,
      },
      {
        id: 'new-credit',
        rawName: 'Origin THC Credit Note',
        currency: 'CNY',
        unitPrice: -200,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: -200,
      },
    ]

    const report = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: currentItems,
      priorLedgerRefs: priorRefs,
    })

    const r16Thc = report.findings.find((f) => f.id === 'R16_HIST_DRIFT_new-thc')
    expect(r16Thc).toBeDefined()
    expect(r16Thc?.severity).toBe('warning')
    expect(r16Thc?.isAdvisory).toBe(true)
    // Excess = (1380 - 1150) * 2 = CNY 460.00 = 46000 minor
    expect(r16Thc?.disputedAmountMinor).toBe(46000)
    expect(r16Thc?.evidence?.increasePct).toBe(20)

    const r16Of = report.findings.find((f) => f.id === 'R16_HIST_DRIFT_new-of')
    expect(r16Of).toBeDefined()
    expect(r16Of?.severity).toBe('advisory')

    // Below-threshold DOC & credit reversal do not trigger R16
    expect(report.findings.some((f) => f.id === 'R16_HIST_DRIFT_new-doc')).toBe(false)
    expect(report.findings.some((f) => f.id === 'R16_HIST_DRIFT_new-credit')).toBe(false)

    // Same-lane cross-forwarder fallback when auditing a new forwarder on the same CNNGB 40HQ lane
    const crossFwdReport = runFreightAudit({
      shipment: { ...BASE_SHIPMENT, forwarderName: 'Brand New Forwarder Co.' },
      billItems: [currentItems[1]!],
      priorLedgerRefs: priorRefs,
    })
    const crossHit = crossFwdReport.findings.find((f) => f.ruleId === 'R16_HISTORICAL_PRICE_DRIFT')
    expect(crossHit?.evidence?.scope).toBe('same_lane')

    // Anti-false-positive: when R4 quote baseline covers THC, R16 yields to R4
    const quotedReport = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: [currentItems[1]!],
      quoteItems: [
        {
          id: 'q-thc',
          rawName: 'Origin THC',
          currency: 'CNY',
          unitPrice: 1380,
          unit: 'per_container',
        },
      ],
      priorLedgerRefs: priorRefs,
    })
    expect(quotedReport.findings.some((f) => f.ruleId === 'R16_HISTORICAL_PRICE_DRIFT')).toBe(false)

    // Anti-false-positive: re-auditing the exact same shipmentRef skips self-comparison in R16
    const sameRefReport = runFreightAudit({
      shipment: { ...BASE_SHIPMENT, shipmentRef: 'NGB-2026-01' },
      billItems: [currentItems[1]!],
      priorLedgerRefs: [priorRefs[0]!],
    })
    expect(sameRefReport.findings.some((f) => f.ruleId === 'R16_HISTORICAL_PRICE_DRIFT')).toBe(false)
  })

  it('computes CFO Spend Intelligence rate-creep trends, renewal tiers, SHA-256 stamp & bilingual A4 UI cleanly', () => {
    const records: LedgerRecord[] = [
      makeArchivedRecord({
        ref: 'NGB-Q1-01',
        savedAt: '2026-01-15T08:00:00Z',
        forwarder: 'Alpha Clean Forwarder',
        thcUnitPrice: 1100,
        docUnitPrice: 450,
        oceanUsdUnitPrice: 2000,
      }),
      makeArchivedRecord({
        ref: 'NGB-Q1-02',
        savedAt: '2026-02-15T08:00:00Z',
        forwarder: 'Alpha Clean Forwarder',
        thcUnitPrice: 1150,
        docUnitPrice: 450,
        oceanUsdUnitPrice: 1850,
      }),
      {
        ...makeArchivedRecord({
          ref: 'NGB-Q1-03',
          savedAt: '2026-03-15T08:00:00Z',
          forwarder: 'Overcharge Express Ltd.',
          thcUnitPrice: 1350,
          docUnitPrice: 500,
          oceanUsdUnitPrice: 2200,
        }),
        totalHardDisputedMinor: 1200000,
        actualRecoveredMinor: 200000,
        counts: { error: 5, warning: 1, advisory: 0 },
      },
    ]

    const analytics = computeLedgerAnalytics(records)
    const intel = computeSpendIntelligence(records, analytics.forwarderStats)

    expect(intel.totalAudits).toBe(3)
    expect(intel.evidenceStamp.sha256).toHaveLength(64)
    expect(intel.evidenceStamp.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // THC climbed from 1100 -> 1350 (+22.7% => spiking)
    const thcTrend = intel.chargeCreepTrends.find((t) => t.canonicalId === 'origin_thc')
    expect(thcTrend).toBeDefined()
    expect(thcTrend?.status).toBe('spiking')
    expect(thcTrend?.driftPct).toBe(22.7)
    expect(intel.spikingChargeCount).toBeGreaterThanOrEqual(1)

    // Renewal tiers include preferred & rebid
    expect(intel.forwarderRenewals.some((f) => f.tier === 'preferred')).toBe(true)
    expect(intel.forwarderRenewals.some((f) => f.tier === 'rebid')).toBe(true)

    const zhBrief = buildExecutiveMarkdownBrief({
      locale: 'zh',
      companyName: 'Ningbo Export Co.',
      periodLabel: '2026 Q1',
      savingsByCurrency: analytics.savingsByCurrency,
      intelligence: intel,
    })
    expect(zhBrief).toContain('Ningbo Export Co.')
    expect(zhBrief).toContain(intel.evidenceStamp.shortCode)
    expect(zhBrief).toContain('+22.7%')

    const enBrief = buildExecutiveMarkdownBrief({
      locale: 'en',
      companyName: 'Ningbo Export Co.',
      periodLabel: '2026 Q1',
      savingsByCurrency: analytics.savingsByCurrency,
      intelligence: intel,
    })
    expect(enBrief).toContain('Forwarder Scorecard')

    // Bilingual SSR rendering of LedgerView (with R16 panel) and ExecutiveAuditReportModal (A4)
    const NOOP = () => {}
    for (const locale of ['zh', 'en'] as const) {
      const ledgerHtml = renderToStaticMarkup(
        <LedgerView
          locale={locale}
          records={records}
          onReopenRecord={NOOP}
          onDeleteRecord={NOOP}
          onClearAll={NOOP}
          onRestoreBackup={async () => {}}
        />,
      )
      expect(ledgerHtml).toContain('R16 Rate Creep')
      expect(ledgerHtml).toContain('+22.7%')

      const modalHtml = renderToStaticMarkup(
        <ExecutiveAuditReportModal
          locale={locale}
          analytics={analytics}
          intelligence={intel}
          onClose={NOOP}
        />,
      )
      expect(modalHtml).toContain(intel.evidenceStamp.shortCode)
      expect(modalHtml).toContain('Overcharge Express Ltd.')
      expect(modalHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
