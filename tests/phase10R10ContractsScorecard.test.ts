import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { matchContractRateCard } from '@/domain/contracts/rateCardMatcher'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import { computeLedgerAnalytics, createLedgerRecord } from '@/storage/auditLedger'
import { buildLedgerManagementWorkbook } from '@/exporters/ledgerAnalyticsExport'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { DEMO_SCENARIOS } from '@/demos/scenarios'

describe('Phase 10: R10 Junk Fee Firewall, Contract Rate Cards & Forwarder Scorecard', () => {
  it('R10 catches stealth redundant admin fees, domestic same-currency wire fees, and large unrecognized catch-alls without false positives', () => {
    // 1. Domestic pure-CNY bill with overlapping Admin Fee + Domestic Bank Wire Fee + large vague catch-all
    const report = runFreightAudit({
      shipment: {
        incoterm: 'FOB',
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
        { id: 'j1', rawName: 'THC 起运港码头费', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        { id: 'j2', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl', billedAmount: 450 },
        { id: 'j3', rawName: '系统录入费 (Admin Fee)', currency: 'CNY', unitPrice: 300, quantity: 1, unit: 'per_bl', billedAmount: 300 },
        { id: 'j4', rawName: '银行手续费 (Bank Wire Fee)', currency: 'CNY', unitPrice: 180, quantity: 1, unit: 'per_bl', billedAmount: 180 },
        { id: 'j5', rawName: '特殊港务协调兜底专款', currency: 'CNY', unitPrice: 1800, quantity: 1, unit: 'per_shipment', billedAmount: 1800 },
      ],
    })

    const r10Findings = report.findings.filter((f) => f.category === 'junk_fee')
    expect(r10Findings).toHaveLength(3)
    expect(r10Findings.some((f) => f.lineItemId === 'j3' && f.severity === 'warning' && f.disputedAmountMinor === 30000)).toBe(true)
    expect(r10Findings.some((f) => f.lineItemId === 'j4' && f.severity === 'warning' && f.disputedAmountMinor === 18000)).toBe(true)
    expect(r10Findings.some((f) => f.lineItemId === 'j5' && f.severity === 'advisory')).toBe(true)

    // 2. Cross-border invoice with USD ocean freight + CNY bank wire fee must NOT trigger domestic bank-fee warning
    const intlReport = runFreightAudit({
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
        { id: 'i1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2400, quantity: 1, unit: 'per_container', billedAmount: 2400 },
        { id: 'i2', rawName: '银行手续费 (Bank Wire Fee)', currency: 'CNY', unitPrice: 150, quantity: 1, unit: 'per_bl', billedAmount: 150 },
      ],
    })
    expect(intlReport.findings.some((f) => f.id === 'R10_BANK_i2')).toBe(false)
  })

  it('matches saved Contract Rate Cards accurately and runs automatic R4 auditing across Monthly SOA shipments', () => {
    const matchedFcl = matchContractRateCard(
      {
        forwarderName: 'Pacific Link Freight',
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 2,
        blCount: 1,
        originPortCode: 'CNNGB',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      DEFAULT_CONTRACT_RATE_CARDS,
    )
    expect(matchedFcl?.id).toBe('rc-pacific-ngb-40hq')

    // Wrong container size (20GP vs 40HQ) or wrong port (CNTAO vs CNNGB) must not mismatch
    const noMatch = matchContractRateCard(
      {
        forwarderName: 'Pacific Link Freight',
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '20GP',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNNGB',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      DEFAULT_CONTRACT_RATE_CARDS,
    )
    expect(noMatch).toBeNull()

    // Run Monthly SOA with Contract Rate Cards -> triggers automatic R4 across matching B/Ls!
    const soaWithContracts = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      contractRateCards: DEFAULT_CONTRACT_RATE_CARDS,
    })

    expect(soaWithContracts.matchedContractShipments).toBeGreaterThanOrEqual(2)
    const hasR4Finding = soaWithContracts.shipments.some((s) =>
      s.report.findings.some((f) => f.category === 'quote'),
    )
    expect(hasR4Finding).toBe(true)
  })

  it('computes Forwarder Integrity Scorecards (A+ vs D), monthly trends, and exports 2-sheet management XLSX', async () => {
    // 1. Clean honest forwarder (0 errors, 0 overcharges -> 100 / A+)
    const cleanShipment = {
      shipmentRef: 'CLEAN-2026-01',
      forwarderName: 'Honest Global Logistics',
      incoterm: 'FOB' as const,
      userRole: 'seller' as const,
      transportMode: 'FCL' as const,
      containerSize: '40HQ' as const,
      containerCount: 1,
      blCount: 1,
      originPortCode: 'CNSHA',
      settlementCurrency: 'CNY' as const,
      benchmarkFxRates: { USD: 7.15 },
    }
    const cleanItems = [
      { id: 'cl-1', rawName: 'THC 起运港码头费', currency: 'CNY' as const, unitPrice: 1150, quantity: 1, unit: 'per_container' as const, billedAmount: 1150 },
      { id: 'cl-2', rawName: 'DOC 文件费', currency: 'CNY' as const, unitPrice: 450, quantity: 1, unit: 'per_bl' as const, billedAmount: 450 },
    ]
    const cleanReport = runFreightAudit({ shipment: cleanShipment, billItems: cleanItems })
    const recClean = createLedgerRecord({
      shipment: cleanShipment,
      billItems: cleanItems,
      quoteItems: [],
      report: cleanReport,
    })

    // 2. Heavy overcharging forwarder (Demo 1 FOB SZX gouging -> low grade D or C)
    const demo1 = DEMO_SCENARIOS[0]!
    const badReport = runFreightAudit({
      shipment: demo1.shipment,
      billItems: demo1.billItems,
      quoteItems: demo1.quoteItems,
    })
    const recBad = createLedgerRecord({
      shipment: demo1.shipment,
      billItems: demo1.billItems,
      quoteItems: demo1.quoteItems,
      report: badReport,
    })

    const analytics = computeLedgerAnalytics([recClean, recBad])
    const honestStat = analytics.forwarderStats.find((f) => f.forwarderName === 'Honest Global Logistics')!
    const badStat = analytics.forwarderStats.find((f) => f.forwarderName === demo1.shipment.forwarderName)!

    expect(honestStat.integrityScore).toBe(100)
    expect(honestStat.grade).toBe('A+')
    expect(honestStat.cleanRatePct).toBe(100)

    expect(badStat.integrityScore).toBeLessThan(50)
    expect(badStat.grade).toBe('D')
    expect(badStat.cleanRatePct).toBe(0)
    expect(badStat.topCategories.length).toBeGreaterThan(0)
    expect(analytics.monthlyTrend.length).toBeGreaterThanOrEqual(1)

    // Management Excel workbook export
    const blob = await buildLedgerManagementWorkbook([recClean, recBad], 'zh')
    expect(blob.size).toBeGreaterThan(3000)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await blob.arrayBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      '货代诚信评分卡',
      '全量审计明细台账',
    ])
  })
})
