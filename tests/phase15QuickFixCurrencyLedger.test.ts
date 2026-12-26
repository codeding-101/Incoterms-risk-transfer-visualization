import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { computeCurrencyBreakdown } from '@/domain/audit/currencyBreakdown'
import { applyQuickFix, getQuickFixSuggestion } from '@/domain/audit/quickFix'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { buildDisputeText, buildDisputeXlsxBuffer } from '@/exporters/disputeSheet'
import {
  clearLedgerRecords,
  computeLedgerAnalytics,
  createLedgerRecord,
  getEffectiveDisputeStatus,
  saveLedgerRecord,
  updateLedgerRecordStatus,
} from '@/storage/auditLedger'

describe('Phase 15: Multi-Currency Breakdown, ESLint Quick-Fix & Ledger Closure', () => {
  it('computes exact multi-currency settlement split, weighted FX, and FX markup loss (including JPY)', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    const split = computeCurrencyBreakdown(demo2.shipment, demo2.billItems, report)
    expect(split.isMultiCurrency).toBe(true)
    expect(split.totalFxMarkupLossMinor).toBeGreaterThan(0)
    expect(split.rows.map((r) => r.currency)).toEqual(['USD', 'CNY'])

    const usdRow = split.rows[0]!
    expect(usdRow.weightedBilledFxRate).toBe(7.45)
    expect(usdRow.benchmarkFxRate).toBe(7.15)
    expect(usdRow.originalBilledMinor).toBe(841500) // 7200 + 360 + 105 + 750 = 8415.00 USD
    expect(usdRow.fxMarkupLossMinor).toBeGreaterThan(200000)

    // Zero-decimal JPY safety check
    const jpyShipment: ShipmentContext = {
      incoterm: 'FOB',
      userRole: 'seller',
      transportMode: 'FCL',
      containerSize: '40HQ',
      containerCount: 1,
      blCount: 1,
      settlementCurrency: 'JPY',
      benchmarkFxRates: { USD: 150 },
    }
    const jpyItems: BillLineItem[] = [
      {
        id: 'j1',
        rawName: 'DOC Fee',
        currency: 'JPY',
        unitPrice: 8000,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 8000,
      },
      {
        id: 'j2',
        rawName: 'AMS Filing',
        currency: 'USD',
        unitPrice: 35,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 35,
        billedFxRate: 160,
      },
    ]
    const jpyReport = runFreightAudit({ shipment: jpyShipment, billItems: jpyItems })
    const jpySplit = computeCurrencyBreakdown(jpyShipment, jpyItems, jpyReport)
    expect(jpySplit.isMultiCurrency).toBe(true)
    const jpyRow = jpySplit.rows.find((r) => r.currency === 'JPY')!
    expect(jpyRow.originalBilledMinor).toBe(8000)
    expect(jpyRow.suggestedOriginalPayableMinor).toBe(8000)
  })

  it('provides and applies deterministic Quick-Fixes for R1 arithmetic, R2 duplicate, R3 per-B/L unit, and R5 FX markup', () => {
    const shipment: ShipmentContext = {
      incoterm: 'CIF',
      userRole: 'seller',
      transportMode: 'FCL',
      containerSize: '40HQ',
      containerCount: 3,
      blCount: 1,
      settlementCurrency: 'CNY',
      benchmarkFxRates: { USD: 7.15 },
    }

    let items: BillLineItem[] = [
      {
        id: 'r1-math',
        rawName: 'Origin THC',
        currency: 'CNY',
        unitPrice: 1150,
        quantity: 3,
        unit: 'per_container',
        billedAmount: 3950, // math error (+500)
      },
      {
        id: 'r3-doc',
        rawName: 'DOC Fee',
        currency: 'CNY',
        unitPrice: 500,
        quantity: 3,
        unit: 'per_container', // unit mismatch (should be per_bl x1)
        billedAmount: 1500,
      },
      {
        id: 'r5-of',
        rawName: 'Ocean Freight All-In',
        currency: 'USD',
        unitPrice: 2000,
        quantity: 3,
        unit: 'per_container',
        billedAmount: 6000,
        billedFxRate: 7.45, // +4.2% FX markup
      },
      {
        id: 'r2-dup-lss',
        rawName: 'LSS Surcharge',
        currency: 'USD',
        unitPrice: 100,
        quantity: 3,
        unit: 'per_container',
        billedAmount: 300,
        billedFxRate: 7.15,
      },
    ]

    const initialReport = runFreightAudit({ shipment, billItems: items })
    const fR1 = initialReport.findings.find((f) => f.ruleId === 'R1_ARITHMETIC')!
    const fR3 = initialReport.findings.find((f) => f.ruleId === 'R3_UNIT_MISMATCH')!
    const fR5 = initialReport.findings.find((f) => f.ruleId === 'R5_FX_MARKUP')!
    const fR2 = initialReport.findings.find((f) => f.ruleId === 'R2_DUPLICATE')!

    expect(getQuickFixSuggestion(fR1, shipment, items)?.actionKind).toBe('FIX_ARITHMETIC')
    expect(getQuickFixSuggestion(fR3, shipment, items)?.actionKind).toBe('FIX_UNIT_PER_BL')
    expect(getQuickFixSuggestion(fR5, shipment, items)?.actionKind).toBe('FIX_FX_TO_BENCHMARK')
    expect(getQuickFixSuggestion(fR2, shipment, items)?.actionKind).toBe('REMOVE_DUPLICATE_LINE')

    // Apply all 4 deterministic Quick-Fixes sequentially
    items = applyQuickFix(fR1, shipment, items)
    items = applyQuickFix(fR3, shipment, items)
    items = applyQuickFix(fR5, shipment, items)
    items = applyQuickFix(fR2, shipment, items)

    expect(items).toHaveLength(3)
    expect(items.find((i) => i.id === 'r1-math')?.billedAmount).toBe(3450)
    expect(items.find((i) => i.id === 'r3-doc')?.unit).toBe('per_bl')
    expect(items.find((i) => i.id === 'r3-doc')?.quantity).toBe(1)
    expect(items.find((i) => i.id === 'r3-doc')?.billedAmount).toBe(500)
    expect(items.find((i) => i.id === 'r5-of')?.billedFxRate).toBe(7.15)

    // Re-audit should have ZERO R1/R2/R3/R5 errors left!
    const cleanReport = runFreightAudit({ shipment, billItems: items })
    expect(cleanReport.counts.error).toBe(0)
    expect(cleanReport.totalHardDisputedMinor).toBe(0)
  })

  it('formats AIR shipment accurately and includes Split-Currency FX table in Dispute Sheet text & XLSX', async () => {
    const airDemo = DEMO_SCENARIOS.find((d) => d.shipment.transportMode === 'AIR')!
    const airReport = runFreightAudit({
      shipment: airDemo.shipment,
      billItems: airDemo.billItems,
      quoteItems: airDemo.quoteItems,
    })

    const bilingualText = buildDisputeText({
      shipment: airDemo.shipment,
      billItems: airDemo.billItems,
      report: airReport,
      language: 'bilingual',
      generatedDate: '2026-06-15',
    })
    expect(bilingualText).toContain('AIR 280 KG / 1 票空运单')
    expect(bilingualText).toContain('AIR 280 KG / 1 AWB')
    expect(bilingualText).not.toContain('1×40HQ')
    expect(bilingualText).toContain('分币种付款与汇损拆解')
    expect(bilingualText).toContain('Split-Currency Settlement Breakdown')

    const xlsxBuf = await buildDisputeXlsxBuffer({
      shipment: airDemo.shipment,
      billItems: airDemo.billItems,
      report: airReport,
      language: 'zh',
    })
    expect(xlsxBuf.byteLength).toBeGreaterThan(2000)
  })

  it('tracks ledger dispute closure status and realized savings cleanly', async () => {
    await clearLedgerRecords()
    const demo2 = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    const rec = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report,
    })
    expect(getEffectiveDisputeStatus(rec)).toBe('disputing')
    await saveLedgerRecord(rec)

    let analytics = computeLedgerAnalytics([rec])
    expect(analytics.savingsByCurrency[0]?.realizedSavedMinor).toBe(0)

    const updated = await updateLedgerRecordStatus(rec.id, 'recovered')
    expect(updated[0]?.disputeStatus).toBe('recovered')

    analytics = computeLedgerAnalytics(updated)
    expect(analytics.savingsByCurrency[0]?.realizedSavedMinor).toBe(report.totalHardDisputedMinor)
    await clearLedgerRecords()
  })
})
