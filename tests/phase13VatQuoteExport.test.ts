import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { compareForwarderQuotes } from '@/domain/quote/quoteComparator'
import {
  buildQuoteCompareSummaryText,
  buildQuoteCompareWorkbook,
} from '@/exporters/quoteCompareExport'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'

describe('Phase 13: R13 Freight VAT Firewall, Quote PK AIR Mode & Approval Exports', () => {
  it('R13 catches illegal >9% goods VAT on freight and bogus tax-points on VAT-exempt international freight without flagging domestic trucking VAT', () => {
    // 1. Illegal 13% VAT rate on freight service -> hard error
    const excessVat = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNSHA',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: [
        { id: 'v1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2000, quantity: 1, unit: 'per_container', billedAmount: 2000 },
        { id: 'v2', rawName: '增值税开票费 (13%)', currency: 'CNY', unitPrice: 13, quantity: 1, unit: 'percentage', billedAmount: 1859 },
      ],
    })
    const err = excessVat.findings.find((f) => f.id === 'R13_EXCESS_RATE_v2')
    expect(err).toBeDefined()
    expect(err!.severity).toBe('error')
    expect(err!.disputedAmountMinor).toBeGreaterThan(50000) // (13-9)/13 * 1859 = 572 CNY

    // 2. Bogus 6% tax point slapped on VAT-exempt international freight -> warning
    const exemptTrap = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNSHA',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: [
        { id: 'v3', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2000, quantity: 1, unit: 'per_container', billedAmount: 2000 },
        { id: 'v4', rawName: '发票税点 6%', currency: 'CNY', unitPrice: 858, quantity: 1, unit: 'per_shipment', billedAmount: 858 },
      ],
    })
    const warn = exemptTrap.findings.find((f) => f.id === 'R13_INTL_EXEMPT_v4')
    expect(warn).toBeDefined()
    expect(warn!.severity).toBe('warning')
    expect(warn!.disputedAmountMinor).toBe(85800)

    // 3. Pure domestic trucking + 6% VAT special invoice -> ZERO R13 false positive
    const domesticOnly = runFreightAudit({
      shipment: {
        incoterm: 'FOB',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNSHA',
        settlementCurrency: 'CNY',
        benchmarkFxRates: {},
      },
      billItems: [
        { id: 'd1', rawName: '国内拖车费', currency: 'CNY', unitPrice: 2000, quantity: 1, unit: 'per_container', billedAmount: 2000 },
        { id: 'd2', rawName: '增值税开票费', currency: 'CNY', unitPrice: 6, quantity: 1, unit: 'percentage', billedAmount: 120 },
      ],
    })
    expect(domesticOnly.findings.some((f) => f.category === 'tax_vat')).toBe(false)
  })

  it('Quote PK supports AIR mode with IATA 1:167 chargeable weight resolution and peer-median AWB/customs omission fill-in', () => {
    const airRes = compareForwarderQuotes({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'AIR',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 2.4,
        actualGrossWeightKg: 280, // IATA CW = ceil(2.4*167*2)/2 = 401 KG
        originPortCode: 'CNSHA',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      offers: [
        {
          id: 'air-full',
          forwarderName: 'SkyDirect All-In',
          quotedFxRates: { USD: 7.15 },
          items: [
            { id: 'af1', rawName: 'Air Freight', currency: 'USD', unitPrice: 4.5, unit: 'per_kg' },
            { id: 'af2', rawName: 'AWB 空运单费', currency: 'CNY', unitPrice: 350, unit: 'per_bl' },
            { id: 'af3', rawName: '出口报关费', currency: 'CNY', unitPrice: 200, unit: 'per_bl' },
          ],
        },
        {
          id: 'air-bait',
          forwarderName: 'CheapAir Omitting Local',
          quotedFxRates: { USD: 7.4 },
          items: [
            { id: 'ab1', rawName: 'Air Freight', currency: 'USD', unitPrice: 4.45, unit: 'per_kg' },
          ],
        },
      ],
    })

    const bait = airRes.offers.find((o) => o.offerId === 'air-bait')!
    // Omitted AWB (350) + Export Customs (200) filled from peer median = 550 CNY
    expect(bait.estimatedOmissionsMinor).toBe(55000)
    expect(bait.fxMarkupExtraMinor).toBeGreaterThan(40000) // 401kg * $4.45 * (7.40 - 7.15)
    expect(airRes.winnerOfferId).toBe('air-full')
  })

  it('builds bilingual Boss Approval summaries and 2-sheet styled Quote PK .xlsx workbooks', async () => {
    const res = compareForwarderQuotes({
      shipment: QUOTE_COMPARE_DEMO.shipment,
      offers: QUOTE_COMPARE_DEMO.offers,
    })

    const zhText = buildQuoteCompareSummaryText(res, QUOTE_COMPARE_DEMO.shipment, 'zh')
    expect(zhText).toContain('【FreightLint 多货代订舱比价审批摘要】')
    expect(zhText).toContain('低报价漏项警示')
    expect(zhText).toContain('CNY 39,448.50')

    const enText = buildQuoteCompareSummaryText(res, QUOTE_COMPARE_DEMO.shipment, 'en')
    expect(enText).toContain('[FreightLint Pre-Booking Quote Comparison Approval Summary]')
    expect(enText).toContain('Low-Ball Bait Exposed')

    const xlsxBlob = await buildQuoteCompareWorkbook(res, QUOTE_COMPARE_DEMO.shipment, 'zh')
    expect(xlsxBlob.size).toBeGreaterThan(3000)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await xlsxBlob.arrayBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      '多货代拉齐比价矩阵',
      '各货代原始报价明细',
    ])
  })
})
