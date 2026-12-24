import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { buildDisputeText, buildDisputeXlsxBuffer } from '@/exporters/disputeSheet'

describe('Bilingual Dispute Sheet exporter (Text & Styled XLSX)', () => {
  const demo3 = DEMO_SCENARIOS.find((d) => d.id === 'demo-lax-dd-buyer')!
  const report = runFreightAudit({
    shipment: demo3.shipment,
    billItems: demo3.billItems,
    quoteItems: demo3.quoteItems,
  })
  const ddResult = calculateDD(demo3.ddSample!)

  it('generates Chinese, English, and Bilingual Dispute Sheets including D&D disputed dates', () => {
    const zh = buildDisputeText({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      report,
      ddInput: demo3.ddSample,
      ddResult,
      includeDD: true,
      language: 'zh',
      generatedDate: '2026-06-10',
    })
    expect(zh).toContain('【物流费用核减与对账异议单】')
    expect(zh).toContain('USD 1,335.00')
    expect(zh).toContain('2026-05-29')
    expect(zh).not.toContain('[FREIGHT INVOICE AUDIT & DISPUTE SHEET]')

    const en = buildDisputeText({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      report,
      ddInput: demo3.ddSample,
      ddResult,
      includeDD: true,
      language: 'en',
      generatedDate: '2026-06-10',
    })
    expect(en).toContain('[FREIGHT INVOICE AUDIT & DISPUTE SHEET]')
    expect(en).toContain('Recoverable D&D Reduction: USD 1,335.00')
    expect(en).not.toContain('【物流费用核减与对账异议单】')

    const bilingual = buildDisputeText({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      report,
      ddInput: demo3.ddSample,
      ddResult,
      includeDD: false,
      language: 'bilingual',
      generatedDate: '2026-06-10',
    })
    expect(bilingual).toContain('【物流费用核减与对账异议单】')
    expect(bilingual).toContain('[FREIGHT INVOICE AUDIT & DISPUTE SHEET]')
    expect(bilingual).not.toContain('Recoverable D&D Reduction')
  })

  it('exports a valid multi-sheet .xlsx workbook containing Summary, Findings, and D&D tabs', async () => {
    const buf = await buildDisputeXlsxBuffer({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      report,
      ddInput: demo3.ddSample,
      ddResult,
      includeDD: true,
      language: 'en',
    })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf)
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Audit Summary',
      'Findings Detail',
      'D&D Daily Audit',
    ])

    const summarySheet = wb.getWorksheet('Audit Summary')!
    expect(summarySheet.rowCount).toBeGreaterThanOrEqual(demo3.billItems.length + 5)

    const ddSheet = wb.getWorksheet('D&D Daily Audit')!
    expect(ddSheet.rowCount).toBe(ddResult.days.length + 1)
  })

  it('preserves exact zero-decimal JPY amounts in .xlsx exports without /100 shrinkage', async () => {
    const jpyShipment = {
      ...demo3.shipment,
      userRole: 'seller' as const,
      settlementCurrency: 'JPY' as const,
      benchmarkFxRates: {},
    }
    const jpyItems = [
      {
        id: 'jp-1',
        rawName: 'DOC Fee',
        currency: 'JPY' as const,
        unitPrice: 12000,
        quantity: 1,
        unit: 'per_bl' as const,
        billedAmount: 15000, // Arithmetic overcharge of 3,000 JPY
      },
    ]
    const jpyReport = runFreightAudit({ shipment: jpyShipment, billItems: jpyItems })
    const buf = await buildDisputeXlsxBuffer({
      shipment: jpyShipment,
      billItems: jpyItems,
      report: jpyReport,
      language: 'en',
    })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buf)
    const s1 = wb.getWorksheet('Audit Summary')!
    const dataRow = s1.getRow(6)
    expect(dataRow.getCell(9).value).toBe(15000)
    expect(dataRow.getCell(10).value).toBe(3000)
    expect(dataRow.getCell(11).value).toBe(12000)
  })
})
