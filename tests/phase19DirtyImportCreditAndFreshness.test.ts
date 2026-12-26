import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { DEFAULT_RULES_PACK } from '@/rules'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import type { ParsedSheet } from '@/importers/tabularTypes'

describe('Phase 19: Dual-Currency Split Columns, 2-Row ERP Headers, Credit Reversals & Benchmark Freshness', () => {
  it('parses Chinese dual-currency split-column Debit Notes (USD + RMB + FX + Settlement) via ExcelJS and runs R1-R14 accurately', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('费用确认单')
    ws.addRow(['中外运国际货运有限公司 · Debit Note'])
    ws.addRow(['提单号: COSU639199881', '起运港: CNNGB', '柜型: 2x40HQ', '贸易条款: CIF'])
    ws.addRow(['费用名称', '数量', '计费单位', 'USD金额', 'RMB金额', '汇率', '折合人民币'])
    ws.addRow(['Ocean Freight All-In', 2, 'CNTR', 4800, 0, 7.45, 35760])
    ws.addRow(['LSS 低硫燃油费', 2, 'CNTR', 240, '', 7.45, 1788])
    ws.addRow(['THC 码头操作费', 2, 'CNTR', 0, 2300, 1, 2300])
    ws.addRow(['DOC 文件费', 2, 'CNTR', '', 1100, 1, 1100])
    ws.addRow(['USD合计', '', '', 5040, '', '', ''])
    ws.addRow(['RMB合计', '', '', '', 3400, '', ''])
    ws.addRow(['折合人民币合计', '', '', '', '', '', 40948])

    const rawBuf = await wb.xlsx.writeBuffer()
    const sheets = await parseXlsxBuffer(rawBuf as ArrayBuffer)
    expect(sheets).toHaveLength(1)

    const mapping = detectColumnMapping(sheets[0]!)
    expect(mapping.headerRowIndex).toBe(2)
    expect(mapping.columns[3]).toBe('usdAmount')
    expect(mapping.columns[4]).toBe('cnyAmount')
    expect(mapping.columns[5]).toBe('billedFxRate')
    expect(mapping.columns[6]).toBe('billedSettlementAmount')

    const mapped = applyColumnMapping(sheets[0]!, mapping, {
      shipment: {
        transportMode: 'FCL',
        containerCount: 2,
        settlementCurrency: 'CNY',
      },
    })

    // 4 real charge rows extracted; all 3 currency footer rows skipped cleanly
    expect(mapped.rows).toHaveLength(4)
    expect(mapped.skippedRows.filter((s) => s.reason === 'footer').length).toBe(3)
    expect(mapped.rows[0]!.item.currency).toBe('USD')
    expect(mapped.rows[0]!.item.billedAmount).toBe(4800)
    expect(mapped.rows[0]!.item.billedFxRate).toBe(7.45)
    expect(mapped.rows[2]!.item.currency).toBe('CNY')
    expect(mapped.rows[2]!.item.billedAmount).toBe(2300)

    // Pipe directly into audit engine: must catch R2 All-In LSS, R3 DOC per-container, and R5 FX 7.45 vs 7.15
    const report = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 2,
        blCount: 1,
        originPortCode: 'CNNGB',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
        fxMarkupThresholdBps: 150,
      },
      billItems: mapped.rows.map((r) => r.item),
    })

    expect(report.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(true)
  })

  it('fuses 2-row stacked ERP headers and splits rows populating both USD & CNY columns in Monthly SOA', () => {
    const stackedSheet: ParsedSheet = {
      name: 'SOA-2Row',
      sourceType: 'xlsx',
      rows: [
        ['', '', '美金 (USD)', '', '人民币 (CNY)', ''],
        ['提单号', '费用项目', '单价', '金额', '金额', '汇率'],
        ['BL-DUAL-001', '海运费 + 港杂打包', '', '2200', '1150', '7.40'],
        ['', 'DOC 文件费', '', '', '450', ''],
        ['', '老客户返佣冲红', '', '(150.00)', '', '7.40'],
        ['本期应付', '', '', '2050', '1600', ''],
      ],
    }

    const mapping = detectColumnMapping(stackedSheet)
    expect(mapping.headerRowIndex).toBe(1)
    expect(mapping.columns[0]).toBe('blNo')
    expect(mapping.columns[1]).toBe('rawName')
    expect(mapping.columns[3]).toBe('usdAmount')
    expect(mapping.columns[4]).toBe('cnyAmount')
    expect(mapping.columns[5]).toBe('billedFxRate')

    const mapped = applyColumnMapping(stackedSheet, mapping, {
      shipment: { transportMode: 'FCL', containerCount: 1, settlementCurrency: 'CNY' },
    })

    // Row 2 splits into 2 exact-currency rows (USD 2200 + CNY 1150); Row 3 -> CNY 450; Row 4 -> USD -150
    expect(mapped.rows).toHaveLength(4)
    expect(mapped.rows[0]!.item.currency).toBe('USD')
    expect(mapped.rows[0]!.item.billedAmount).toBe(2200)
    expect(mapped.rows[1]!.item.currency).toBe('CNY')
    expect(mapped.rows[1]!.item.billedAmount).toBe(1150)
    expect(mapped.rows[2]!.item.blNo).toBe('BL-DUAL-001') // merged B/L filled down
    expect(mapped.rows[3]!.item.currency).toBe('USD')
    expect(mapped.rows[3]!.item.billedAmount).toBe(-150) // accounting parentheses negative

    const soa = runBatchSoaAudit({
      defaultShipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: mapped.rows.map((r) => r.item),
    })

    expect(soa.totalShipments).toBe(1)
    expect(soa.shipments[0]!.blNo).toBe('BL-DUAL-001')
  })

  it('prevents R2/R3/R4/R5 false positives on legitimate credit reversals & rebates while still catching real duplicates', () => {
    // 1. Original THC +1150, reversed THC -1150, re-billed corrected THC +1150, plus unquoted rebate -200 USD @ 7.45
    const report = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 2,
        blCount: 1,
        originPortCode: 'CNSHA',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
        fxMarkupThresholdBps: 150,
      },
      quoteItems: [
        { id: 'q1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 2, unit: 'per_container' },
        { id: 'q2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container' },
        { id: 'q3', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
      ],
      billItems: [
        { id: 'b1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 2, unit: 'per_container', billedAmount: 4800, billedFxRate: 7.15 },
        { id: 'b2', rawName: 'THC 码头费', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container', billedAmount: 2300 },
        { id: 'b3', rawName: 'THC 冲红减免', currency: 'CNY', unitPrice: -1150, quantity: 2, unit: 'per_container', billedAmount: -2300 },
        { id: 'b4', rawName: 'THC 修正重开', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container', billedAmount: 2300 },
        { id: 'b5', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl', billedAmount: 450 },
        { id: 'b6', rawName: 'DOC 冲红', currency: 'CNY', unitPrice: -450, quantity: 2, unit: 'per_container', billedAmount: -900 },
        { id: 'b7', rawName: 'LSS 退费', currency: 'USD', unitPrice: -120, quantity: 1, unit: 'per_container', billedAmount: -120, billedFxRate: 7.45 },
        { id: 'b8', rawName: '老客户协议返佣折扣', currency: 'USD', unitPrice: -200, quantity: 1, unit: 'per_shipment', billedAmount: -200, billedFxRate: 7.45 },
      ],
    })

    // ZERO false R2 duplicates / All-In errors, ZERO false R3 unit error on negative DOC, ZERO false R4 unquoted / R5 FX on rebates
    expect(report.findings.filter((f) => f.ruleId === 'R2_DUPLICATE')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'R4_QUOTE_VARIANCE')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'R5_FX_MARKUP')).toHaveLength(0)

    // 2. If a THIRD positive THC is billed after only ONE reversal, R2 MUST still catch the true duplicate
    const realDup = runFreightAudit({
      shipment: {
        incoterm: 'FOB',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        settlementCurrency: 'CNY',
        benchmarkFxRates: {},
      },
      billItems: [
        { id: 't1', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        { id: 't2', rawName: 'THC 冲红', currency: 'CNY', unitPrice: -1150, quantity: 1, unit: 'per_container', billedAmount: -1150 },
        { id: 't3', rawName: 'THC 重开', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        { id: 't4', rawName: '码头操作费', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
      ],
    })
    const dupHits = realDup.findings.filter((f) => f.ruleId === 'R2_DUPLICATE')
    expect(dupHits).toHaveLength(1)
    expect(dupHits[0]!.lineItemId).toBe('t4')
  })

  it('evaluates rule-pack benchmark freshness across fresh, aging, stale, and custom-override states', () => {
    const fresh = evaluateRulesPackFreshness(DEFAULT_RULES_PACK, {}, '2026-12-26')
    expect(fresh.overallStatus).toBe('fresh')
    expect(fresh.staleCount).toBe(0)
    expect(fresh.packs.ddTariffs.status).toBe('fresh')
    expect(fresh.packs.ddTariffs.ageDays).toBe(25)

    // 250 days later -> aging (>180d, <=365d)
    const aging = evaluateRulesPackFreshness(DEFAULT_RULES_PACK, {}, '2027-08-10')
    expect(aging.overallStatus).toBe('aging')
    expect(aging.agingCount).toBe(4)

    // >365 days later -> stale, except customized pack which reports 'custom'
    const staleWithCustom = evaluateRulesPackFreshness(
      DEFAULT_RULES_PACK,
      { ddTariffs: DEFAULT_RULES_PACK.ddTariffs },
      '2028-01-15',
    )
    expect(staleWithCustom.overallStatus).toBe('stale')
    expect(staleWithCustom.packs.ddTariffs.status).toBe('custom')
    expect(staleWithCustom.packs.portBenchmarks.status).toBe('stale')
    expect(staleWithCustom.staleCount).toBe(3)

    // Default UTC today date & malformed updatedAt fallback cleanly to fresh without throwing
    const defaultNow = evaluateRulesPackFreshness(DEFAULT_RULES_PACK)
    expect(defaultNow.referenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const badDateRes = evaluateRulesPackFreshness(
      { ...DEFAULT_RULES_PACK, taxonomy: { ...DEFAULT_RULES_PACK.taxonomy, updatedAt: 'invalid-date' } },
      {},
      '2026-12-26',
    )
    expect(badDateRes.packs.taxonomy.ageDays).toBeNull()
    expect(badDateRes.packs.taxonomy.status).toBe('fresh')
  })
})
