import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { computeChargeableMetrics } from '@/domain/audit/rules/chargeableWeightRule'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { createLedgerRecord, ledgerRecordsToPriorRefs } from '@/storage/auditLedger'
import {
  buildBatchSoaDisputeText,
  buildBatchSoaXlsxBuffer,
} from '@/exporters/batchDisputeExport'

describe('Phase 7: R7 Chargeable Weight/Volume, R8 Prior-Ledger Firewall, and Monthly SOA Batch Audit', () => {
  it('R7 computes exact LCL W/M revenue tons and IATA AIR volumetric weights', () => {
    // LCL light cargo: 4.2 CBM / 1100 KG at 1:1000 -> max(4.2, 1.1, 1) = 4.2 CBM
    const lclLight = computeChargeableMetrics({
      incoterm: 'FOB',
      userRole: 'seller',
      transportMode: 'LCL',
      containerCount: 1,
      blCount: 1,
      volumeCbm: 4.2,
      actualGrossWeightKg: 1100,
      volumetricRatioKgPerCbm: 1000,
      settlementCurrency: 'CNY',
      benchmarkFxRates: {},
    })
    expect(lclLight?.expectedChargeableQty).toBe(4.2)

    // LCL heavy cargo: 2.0 CBM / 3500 KG at 1:1000 -> 3.5 RT
    const lclHeavy = computeChargeableMetrics({
      incoterm: 'FOB',
      userRole: 'seller',
      transportMode: 'LCL',
      containerCount: 1,
      blCount: 1,
      volumeCbm: 2.0,
      actualGrossWeightKg: 3500,
      volumetricRatioKgPerCbm: 1000,
      settlementCurrency: 'CNY',
      benchmarkFxRates: {},
    })
    expect(lclHeavy?.expectedChargeableQty).toBe(3.5)

    // AIR volumetric: 0.576 CBM * 167 = 96.192 -> rounds up to 96.5 KG (> 65 KG actual gross)
    const airVol = computeChargeableMetrics({
      incoterm: 'CIF',
      userRole: 'seller',
      transportMode: 'AIR',
      containerCount: 1,
      blCount: 1,
      volumeCbm: 0.576,
      actualGrossWeightKg: 65,
      volumetricRatioKgPerCbm: 167,
      settlementCurrency: 'CNY',
      benchmarkFxRates: {},
    })
    expect(airVol?.expectedChargeableQty).toBe(96.5)
  })

  it('R7 flags inflated LCL CBM and AIR chargeable KG with exact overcharge math', () => {
    // Air freight: expected 96.5 KG, forwarder bills 125 KG at $4.20/KG
    const report = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'AIR',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 0.576,
        actualGrossWeightKg: 65,
        volumetricRatioKgPerCbm: 167,
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        {
          id: 'air-1',
          rawName: 'Air Freight',
          currency: 'USD',
          unitPrice: 4.2,
          quantity: 125,
          unit: 'per_kg',
          billedAmount: 525,
        },
      ],
    })

    const r7 = report.findings.find((f) => f.ruleId === 'R7_CHARGEABLE_WEIGHT')
    expect(r7).toBeDefined()
    expect(r7?.severity).toBe('error')
    // (125 - 96.5) = 28.5 KG * $4.20 = $119.70
    expect(r7?.disputedAmountMinor).toBe(11970)
  })

  it('R8 detects cross-month duplicate billing when shipmentRef & charge match an archived ledger record', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const priorRecord = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: runFreightAudit({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
      }),
    })
    const priorRefs = ledgerRecordsToPriorRefs([priorRecord])

    const report = runFreightAudit({
      shipment: { ...demo2.shipment, shipmentRef: '  ngb-uswc-20260509 ' }, // case/space insensitive
      billItems: [
        {
          id: 'dup-month-1',
          rawName: 'Ocean Freight All-In',
          currency: 'USD',
          unitPrice: 2400,
          quantity: 3,
          unit: 'per_container',
          billedAmount: 7200,
          billedFxRate: 7.2,
        },
      ],
      priorLedgerRefs: priorRefs,
    })

    const r8 = report.findings.find((f) => f.ruleId === 'R8_PRIOR_LEDGER_DUP')
    expect(r8).toBeDefined()
    expect(r8?.severity).toBe('error')
    expect(r8?.disputedAmountMinor).toBe(5184000) // 7200 * 7.20 = 51,840 CNY
  })

  it('auto-maps B/L No. column in Monthly SOA spreadsheets and runs batch audit across all 5 demo shipments', async () => {
    const sheet = {
      name: 'May SOA',
      sourceType: 'xlsx' as const,
      rows: [
        ['提单号', '费用项目', '币种', '单价', '数量', '原币金额', '汇率'],
        ['BL-001', 'THC', 'CNY', '1150', '1', '1150', '1'],
        ['BL-002', 'THC', 'CNY', '1150', '1', '1150', '1'],
      ],
    }
    const mapping = detectColumnMapping(sheet)
    expect(mapping.columns[0]).toBe('blNo')
    const mapped = applyColumnMapping(sheet, mapping)
    expect(mapped.rows[0]?.item.blNo).toBe('BL-001')
    expect(mapped.rows[1]?.item.blNo).toBe('BL-002')

    // Run full 5-B/L Monthly SOA demo WITH Demo 2 archived in ledger -> triggers R8 on B/L 5!
    const demo2 = DEMO_SCENARIOS[1]!
    const priorRecord = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: runFreightAudit({ shipment: demo2.shipment, billItems: demo2.billItems }),
    })

    const batch = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      priorLedgerRefs: ledgerRecordsToPriorRefs([priorRecord]),
    })

    expect(batch.totalShipments).toBe(5)
    expect(batch.cleanShipments).toBe(1) // PLF-260501 is clean
    expect(batch.flaggedShipments).toBe(4) // 4 flagged B/Ls

    const bl4 = batch.shipments.find((s) => s.blNo === 'PLF-260504')!
    expect(bl4.report.findings.some((f) => f.ruleId === 'R7_CHARGEABLE_WEIGHT')).toBe(true)

    const bl5 = batch.shipments.find((s) => s.blNo === 'NGB-USWC-20260509')!
    expect(bl5.report.findings.some((f) => f.ruleId === 'R8_PRIOR_LEDGER_DUP')).toBe(true)

    // Verify batch text & multi-sheet XLSX export
    const textZh = buildBatchSoaDisputeText(batch, MONTHLY_SOA_DEMO.forwarderName, 'zh')
    expect(textZh).toContain('月结物流对账单 (SOA)')
    expect(textZh).toContain('NGB-USWC-20260509')

    const xlsxBuf = await buildBatchSoaXlsxBuffer(batch, MONTHLY_SOA_DEMO.forwarderName, 'en')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(xlsxBuf)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['SOA Summary by BL', 'All SOA Findings'])
  })
})
