import { describe, expect, it } from 'vitest'
import {
  runFreightAudit,
  type AuditInput,
  type AuditRule,
  type ShipmentContext,
} from '@/domain/audit/auditPipeline'

const baseFclCifShipment: ShipmentContext = {
  shipmentRef: 'NB-2026-001',
  forwarderName: 'Demo Freight Co.',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 3,
  blCount: 1,
  originPortCode: 'CNNGB',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('FreightAudit 6-rule deterministic pipeline', () => {
  it('returns zero findings on a clean, compliant invoice', () => {
    const input: AuditInput = {
      shipment: baseFclCifShipment,
      quoteItems: [
        { id: 'q1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2400, quantity: 3, unit: 'per_container' },
        { id: 'q2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 3, unit: 'per_container' },
        { id: 'q3', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
      ],
      billItems: [
        {
          id: 'b1',
          rawName: 'Ocean Freight',
          currency: 'USD',
          unitPrice: 2400,
          quantity: 3,
          unit: 'per_container',
          billedAmount: 7200,
          billedFxRate: 7.2, // +0.70% within 1.50% threshold
          billedSettlementAmount: 51840,
        },
        {
          id: 'b2',
          rawName: 'THC',
          currency: 'CNY',
          unitPrice: 1150,
          quantity: 3,
          unit: 'per_container',
          billedAmount: 3450,
        },
        {
          id: 'b3',
          rawName: 'DOC',
          currency: 'CNY',
          unitPrice: 450,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 450,
        },
      ],
    }

    const report = runFreightAudit(input)
    expect(report.findings).toHaveLength(0)
    expect(report.totalBilledMinor).toBe(5574000)
    expect(report.totalHardDisputedMinor).toBe(0)
    expect(report.auditedPayableMinor).toBe(5574000)
  })

  it('R1 catches original line arithmetic overcharge and settlement conversion mismatch', () => {
    const report = runFreightAudit({
      shipment: baseFclCifShipment,
      billItems: [
        {
          id: 'b1',
          rawName: 'THC',
          currency: 'CNY',
          unitPrice: 1150,
          quantity: 3,
          unit: 'per_container',
          billedAmount: 3850, // should be 3450 (+400 error)
        },
        {
          id: 'b2',
          rawName: 'Ocean Freight',
          currency: 'USD',
          unitPrice: 1000,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 1000,
          billedFxRate: 7.2,
          billedSettlementAmount: 7500, // should be 7200 (+300 error)
        },
      ],
    })

    const r1 = report.findings.filter((f) => f.ruleId === 'R1_ARITHMETIC')
    expect(r1).toHaveLength(2)
    expect(r1[0]?.disputedAmountMinor).toBe(40000)
    expect(r1[1]?.disputedAmountMinor).toBe(30000)
    expect(report.totalHardDisputedMinor).toBe(70000)
  })

  it('R2 catches alias-disguised duplicates (THC + 码头操作费) and exclusive conflicts (THC + ORC)', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, originPortCode: 'CNSZX', containerCount: 1 },
      billItems: [
        { id: 'b1', rawName: 'THC', currency: 'CNY', unitPrice: 1200, quantity: 1, unit: 'per_container', billedAmount: 1200 },
        { id: 'b2', rawName: '起运港码头操作费', currency: 'CNY', unitPrice: 1200, quantity: 1, unit: 'per_container', billedAmount: 1200 },
        { id: 'b3', rawName: 'ORC', currency: 'USD', unitPrice: 269, quantity: 1, unit: 'per_container', billedAmount: 269, billedFxRate: 7.15 },
      ],
    })

    const r2 = report.findings.filter((f) => f.ruleId === 'R2_DUPLICATE')
    expect(r2).toHaveLength(2)
    expect(r2[0]?.lineItemId).toBe('b2')
    expect(r2[1]?.lineItemId).toBe('b3')
  })

  it('R2 does not false-positive when identical charges belong to different container numbers', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 2 },
      billItems: [
        { id: 'b1', rawName: 'THC', containerNo: 'MSKU1111111', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        { id: 'b2', rawName: 'THC', containerNo: 'MSKU2222222', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
      ],
    })

    expect(report.findings.filter((f) => f.ruleId === 'R2_DUPLICATE')).toHaveLength(0)
  })

  it('R2 catches separate fuel/peak surcharges billed alongside Ocean Freight All-In', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 1 },
      billItems: [
        { id: 'b1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2600, quantity: 1, unit: 'per_container', billedAmount: 2600, billedFxRate: 7.15 },
        { id: 'b2', rawName: 'LSS 低硫燃油附加费', currency: 'USD', unitPrice: 120, quantity: 1, unit: 'per_container', billedAmount: 120, billedFxRate: 7.15 },
        { id: 'b3', rawName: 'PSS 旺季附加费', currency: 'USD', unitPrice: 300, quantity: 1, unit: 'per_container', billedAmount: 300, billedFxRate: 7.15 },
      ],
    })

    const r2 = report.findings.filter((f) => f.ruleId === 'R2_DUPLICATE')
    expect(r2).toHaveLength(2)
    expect(r2.map((f) => f.lineItemId)).toEqual(['b2', 'b3'])
  })

  it('R3 catches per-B/L charges (DOC, AMS) improperly multiplied by container count on multi-container FCL', () => {
    const report = runFreightAudit({
      shipment: baseFclCifShipment, // 3 containers, 1 B/L
      billItems: [
        { id: 'b1', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 500, quantity: 3, unit: 'per_container', billedAmount: 1500 },
        { id: 'b2', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 35, quantity: 3, unit: 'per_container', billedAmount: 105, billedFxRate: 7.15 },
        { id: 'b3', rawName: 'Seal 封条费', currency: 'CNY', unitPrice: 50, quantity: 3, unit: 'per_container', billedAmount: 150 },
      ],
    })

    const r3 = report.findings.filter((f) => f.ruleId === 'R3_UNIT_MISMATCH')
    expect(r3).toHaveLength(2)
    expect(r3[0]?.lineItemId).toBe('b1')
    expect(r3[0]?.disputedAmountMinor).toBe(100000) // overcharged 2 * 500 = 1000 CNY
    expect(r3[1]?.lineItemId).toBe('b2')
    expect(r3[1]?.disputedAmountMinor).toBe(50050) // overcharged 2 * 35 * 7.15 = 500.50 CNY
  })

  it('R4 catches unquoted surprise surcharges and over-quoted unit prices even across aliases', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 1 },
      quoteItems: [
        { id: 'q1', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
        { id: 'q2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container' },
      ],
      billItems: [
        // Renamed DOC -> 提单费 and raised price from 450 to 650
        { id: 'b1', rawName: '提单费', currency: 'CNY', unitPrice: 650, quantity: 1, unit: 'per_bl', billedAmount: 650 },
        { id: 'b2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        // Unquoted surprise fee
        { id: 'b3', rawName: 'PSS 旺季附加费', currency: 'USD', unitPrice: 400, quantity: 1, unit: 'per_container', billedAmount: 400, billedFxRate: 7.15 },
      ],
    })

    const r4 = report.findings.filter((f) => f.ruleId === 'R4_QUOTE_VARIANCE')
    expect(r4).toHaveLength(2)
    expect(r4.find((f) => f.lineItemId === 'b1')?.disputedAmountMinor).toBe(20000)
    expect(r4.find((f) => f.lineItemId === 'b3')?.disputedAmountMinor).toBe(286000)
  })

  it('R5 detects hidden FX markup above threshold and escalates severity at >= 3%', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 1 }, // USD benchmark = 7.15, threshold = 150 bps
      billItems: [
        // +4.20% -> error
        { id: 'b1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2000, quantity: 1, unit: 'per_container', billedAmount: 2000, billedFxRate: 7.45 },
        // +2.10% -> warning
        { id: 'b2', rawName: 'AMS', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl', billedAmount: 35, billedFxRate: 7.3 },
        // +0.70% -> clean
        { id: 'b3', rawName: 'Marine Insurance', currency: 'USD', unitPrice: 100, quantity: 1, unit: 'per_shipment', billedAmount: 100, billedFxRate: 7.2 },
      ],
    })

    const r5 = report.findings.filter((f) => f.ruleId === 'R5_FX_MARKUP')
    expect(r5).toHaveLength(2)
    expect(r5[0]?.severity).toBe('error')
    expect(r5[0]?.disputedAmountMinor).toBe(60000) // 2000 * (7.45 - 7.15) = 600 CNY
    expect(r5[1]?.severity).toBe('warning')
    expect(r5[1]?.disputedAmountMinor).toBe(525) // 35 * (7.30 - 7.15) = 5.25 CNY
  })

  it('R6 flags Incoterms boundary violations (FOB seller billed Ocean Freight & DTHC)', () => {
    const report = runFreightAudit({
      shipment: {
        ...baseFclCifShipment,
        incoterm: 'FOB',
        userRole: 'seller',
        containerCount: 1,
      },
      billItems: [
        { id: 'b1', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
        { id: 'b2', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2200, quantity: 1, unit: 'per_container', billedAmount: 2200, billedFxRate: 7.15 },
        { id: 'b3', rawName: 'DTHC 目的港码头费', currency: 'USD', unitPrice: 450, quantity: 1, unit: 'per_container', billedAmount: 450, billedFxRate: 7.15 },
      ],
    })

    const incotermFindings = report.findings.filter((f) => f.category === 'incoterm')
    expect(incotermFindings).toHaveLength(2)
    expect(incotermFindings.map((f) => f.lineItemId)).toEqual(['b2', 'b3'])
  })

  it('R6 warns CIF buyer about destination CISF freight-shifting trap', () => {
    const report = runFreightAudit({
      shipment: {
        ...baseFclCifShipment,
        incoterm: 'CIF',
        userRole: 'buyer',
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        settlementCurrency: 'USD',
        benchmarkFxRates: { CNY: 0.14 },
      },
      billItems: [
        { id: 'b1', rawName: 'CISF China Import Service Fee', currency: 'USD', unitPrice: 145, quantity: 8, unit: 'per_cbm', billedAmount: 1160 },
      ],
    })

    const cisf = report.findings.find((f) => f.id.startsWith('R6_CISF_'))
    expect(cisf).toBeDefined()
    expect(cisf?.severity).toBe('warning')
  })

  it('R6 catches FOB Shenzhen LCL nominated forwarder excessive local charges against port benchmarks', () => {
    const report = runFreightAudit({
      shipment: {
        incoterm: 'FOB',
        userRole: 'seller',
        isNominatedForwarder: true,
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 6,
        originPortCode: 'CNSZX',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: [
        // Shenzhen LCL CFS max is 320 CNY/CBM; billed 780 CNY/CBM (+144%!) -> escalated warning
        { id: 'b1', rawName: '拼箱费 CFS', currency: 'CNY', unitPrice: 780, quantity: 6, unit: 'per_cbm', billedAmount: 4680 },
        // Shenzhen LCL DOC max is 550 CNY; billed 950 CNY (+73%) -> escalated warning
        { id: 'b2', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 950, quantity: 1, unit: 'per_bl', billedAmount: 950 },
      ],
    })

    const benchFindings = report.findings.filter((f) => f.category === 'benchmark')
    expect(benchFindings).toHaveLength(2)
    expect(benchFindings[0]?.severity).toBe('warning')
    expect(benchFindings[0]?.disputedAmountMinor).toBe((780 - 320) * 6 * 100)
    expect(benchFindings[1]?.disputedAmountMinor).toBe((950 - 550) * 100)
  })

  it('deduplicates overlapping findings on the same line so disputable savings never exceed billed amount', () => {
    const report = runFreightAudit({
      shipment: baseFclCifShipment, // 3 containers, 1 B/L
      quoteItems: [
        { id: 'q1', rawName: 'DOC', currency: 'CNY', unitPrice: 400, quantity: 1, unit: 'per_bl' },
      ],
      billItems: [
        // Triggers R3 (unit mismatch: 3x500 vs 1x500 = +1000) AND R4 (over-quote: 1500 vs 400 = +1100)
        { id: 'b1', rawName: 'DOC', currency: 'CNY', unitPrice: 500, quantity: 3, unit: 'per_container', billedAmount: 1500 },
      ],
    })

    const line = report.lineSummaries[0]!
    expect(line.findings.length).toBeGreaterThanOrEqual(2)
    // Max of (1000, 1100) = 1100 CNY (NOT 2100 CNY!)
    expect(line.hardDisputedMinor).toBe(110000)
    expect(line.auditedPayableMinor).toBe(40000)
    expect(report.totalHardDisputedMinor).toBeLessThanOrEqual(report.totalBilledMinor)
  })

  it('supports injecting custom pluggable audit rules without modifying core pipeline', () => {
    const customRule: AuditRule = {
      id: 'CUSTOM_TEST',
      category: 'benchmark',
      evaluate(ctx) {
        return ctx.lines.map((l) => ({
          id: `CUSTOM_${l.item.id}`,
          ruleId: 'CUSTOM_TEST',
          category: 'benchmark',
          severity: 'advisory',
          lineItemId: l.item.id,
          titleZh: '自定义规则命中',
          titleEn: 'Custom Rule Hit',
          detailZh: '测试扩展插件',
          detailEn: 'Custom rule plugin test',
          disputedAmountMinor: 1000,
          isAdvisory: true,
        }))
      },
    }

    const report = runFreightAudit(
      {
        shipment: baseFclCifShipment,
        billItems: [{ id: 'b1', rawName: 'Custom Fee', currency: 'CNY', unitPrice: 100, quantity: 1, unit: 'per_bl', billedAmount: 100 }],
      },
      { rules: [customRule] },
    )

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]?.ruleId).toBe('CUSTOM_TEST')
    expect(report.totalAdvisoryDisputedMinor).toBe(1000)
  })

  it('R1 flags underbilling as warning with zero disputed overcharge', () => {
    const report = runFreightAudit({
      shipment: baseFclCifShipment,
      billItems: [
        {
          id: 'b1',
          rawName: 'THC',
          currency: 'CNY',
          unitPrice: 1150,
          quantity: 3,
          unit: 'per_container',
          billedAmount: 3000, // underbilled vs 3450
        },
      ],
    })
    const f = report.findings.find((x) => x.ruleId === 'R1_ARITHMETIC')
    expect(f?.severity).toBe('warning')
    expect(f?.disputedAmountMinor).toBe(0)
  })

  it('R3 does not false-positive on single-container FCL shipments', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 1, blCount: 1 },
      billItems: [
        { id: 'b1', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_container', billedAmount: 450 },
      ],
    })
    expect(report.findings.filter((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toHaveLength(0)
  })

  it('R4 catches cross-currency over-quote using benchmark FX rates', () => {
    const report = runFreightAudit({
      shipment: { ...baseFclCifShipment, containerCount: 1 },
      quoteItems: [
        // Quoted 100 USD (~715 CNY at benchmark 7.15)
        { id: 'q1', rawName: 'Export Customs', currency: 'USD', unitPrice: 100, quantity: 1, unit: 'per_bl' },
      ],
      billItems: [
        // Billed 1,000 CNY -> +285 CNY over-quote
        { id: 'b1', rawName: '出口报关费', currency: 'CNY', unitPrice: 1000, quantity: 1, unit: 'per_bl', billedAmount: 1000 },
      ],
    })
    const r4 = report.findings.find((f) => f.id === 'R4_OVERQUOTE_CCY_b1')
    expect(r4).toBeDefined()
    expect(r4?.disputedAmountMinor).toBe(28500)
  })

  it('R6 flags DDP buyer billed import duties and EXW seller billed export customs', () => {
    const ddpBuyer = runFreightAudit({
      shipment: { ...baseFclCifShipment, incoterm: 'DDP', userRole: 'buyer', containerCount: 1 },
      billItems: [
        { id: 'b1', rawName: 'Import Duty & VAT', currency: 'USD', unitPrice: 1200, quantity: 1, unit: 'per_shipment', billedAmount: 1200, billedFxRate: 7.15 },
      ],
    })
    expect(ddpBuyer.findings.some((f) => f.category === 'incoterm')).toBe(true)

    const exwSeller = runFreightAudit({
      shipment: { ...baseFclCifShipment, incoterm: 'EXW', userRole: 'seller', containerCount: 1 },
      billItems: [
        { id: 'b1', rawName: '出口报关费', currency: 'CNY', unitPrice: 300, quantity: 1, unit: 'per_bl', billedAmount: 300 },
      ],
    })
    expect(exwSeller.findings.some((f) => f.category === 'incoterm')).toBe(true)
  })

  it('audits a realistic CIF Ningbo 3x40HQ messy forwarder invoice catching 5 simultaneous trap types', () => {
    const report = runFreightAudit({
      shipment: baseFclCifShipment, // CIF seller, Ningbo, 3x40HQ, 1 B/L, USD benchmark 7.15
      quoteItems: [
        { id: 'q1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 3, unit: 'per_container' },
        { id: 'q2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 3, unit: 'per_container' },
        { id: 'q3', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
        { id: 'q4', rawName: 'AMS', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl' },
      ],
      billItems: [
        // 1. FX markup: 7.45 vs 7.15 (+4.20% = 2160 CNY hidden FX markup!)
        { id: 'b1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 3, unit: 'per_container', billedAmount: 7200, billedFxRate: 7.45 },
        // 2. All-In duplicate + unquoted surprise: LSS billed separately
        { id: 'b2', rawName: 'LSS 低硫油费', currency: 'USD', unitPrice: 100, quantity: 3, unit: 'per_container', billedAmount: 300, billedFxRate: 7.45 },
        // 3. Legitimate THC
        { id: 'b3', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 3, unit: 'per_container', billedAmount: 3450 },
        // 4. Per-B/L DOC billed x3 containers (+900 CNY)
        { id: 'b4', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, quantity: 3, unit: 'per_container', billedAmount: 1350 },
        // 5. Incoterms violation + unquoted: Destination THC billed to CIF seller!
        { id: 'b5', rawName: 'DTHC 目的港码头费', currency: 'USD', unitPrice: 350, quantity: 3, unit: 'per_container', billedAmount: 1050, billedFxRate: 7.45 },
      ],
    })

    const categories = new Set(report.findings.map((f) => f.category))
    expect(categories.has('fx')).toBe(true)
    expect(categories.has('duplicate')).toBe(true)
    expect(categories.has('unit')).toBe(true)
    expect(categories.has('quote')).toBe(true)
    expect(categories.has('incoterm')).toBe(true)
    expect(report.totalHardDisputedMinor).toBeGreaterThan(1000000) // > 10,000 CNY recovered!
    expect(report.auditedPayableMinor).toBe(report.totalBilledMinor - report.totalHardDisputedMinor)
  })
})
