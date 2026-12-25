import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  computeLandedCostAllocation,
  filterAuditReportByFindingIds,
} from '@/domain/audit/landedCost'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import { decodeRuleShareHash, encodeRuleShareHash } from '@/storage/shareLink'

describe('Phase 11: R11 Air/Express Auditor, Selective Dispute, Landed Cost & Rate-Card Share', () => {
  it('Demo 5 (PVG-LAX Air Cargo) triggers R2, R5, R7, R10, and R11 (÷5000 divisor, FSC & SSC)', () => {
    const demo5 = DEMO_SCENARIOS.find((d) => d.id === 'demo-pvg-air-fsc')!
    expect(demo5).toBeDefined()

    const report = runFreightAudit({
      shipment: demo5.shipment,
      billItems: demo5.billItems,
      quoteItems: demo5.quoteItems,
    })

    const categories = new Set(report.findings.map((f) => f.category))
    expect(categories.has('duplicate')).toBe(true) // AWB + DOC conflict group
    expect(categories.has('fx')).toBe(true) // USD 7.38 vs 7.15
    expect(categories.has('weight_volume')).toBe(true) // 480 kg vs 401 kg
    expect(categories.has('junk_fee')).toBe(true) // Admin Fee
    expect(categories.has('air_surcharge')).toBe(true) // R11

    expect(report.findings.some((f) => f.id === 'R11_DIVISOR_air-1')).toBe(true)
    expect(report.findings.some((f) => f.id === 'R11_FSC_IMPLIED_air-2')).toBe(true)
    expect(report.findings.some((f) => f.id === 'R11_SSC_air-3')).toBe(true)
    expect(report.totalHardDisputedMinor).toBeGreaterThan(350000) // > 3,500 CNY recoverable
  })

  it('R11 flags percentage FSC above 25% and IATA weight-break cliff zone without false positives on clean air bills', () => {
    const cliffReport = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'AIR',
        containerCount: 1,
        blCount: 1,
        actualGrossWeightKg: 92,
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        {
          id: 'af-92',
          rawName: 'Air Freight',
          currency: 'USD',
          unitPrice: 6.5,
          quantity: 92, // 8% below +100kg break -> triggers cliff advisory!
          unit: 'per_kg',
          billedAmount: 598,
        },
        {
          id: 'fsc-32',
          rawName: 'Air FSC',
          currency: 'USD',
          unitPrice: 32, // 32% > 25% ceiling
          quantity: 1,
          unit: 'percentage',
          billedAmount: 191.36,
        },
      ],
    })

    const breakFinding = cliffReport.findings.find((f) => f.id === 'R11_BREAK_af-92')
    expect(breakFinding).toBeDefined()
    expect(breakFinding!.evidence?.nextWeightBreakKg).toBe(100)
    expect(breakFinding!.evidence?.breakEvenUnitPrice).toBe(5.98)

    const pctFsc = cliffReport.findings.find((f) => f.id === 'R11_FSC_PCT_fsc-32')
    expect(pctFsc).toBeDefined()
    expect(pctFsc!.disputedAmountMinor).toBeGreaterThan(4000) // ~$41.86 excess

    // Clean 150kg shipment with 18% FSC triggers zero R11 findings
    const cleanAir = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'AIR',
        containerCount: 1,
        blCount: 1,
        actualGrossWeightKg: 150,
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        { id: 'af-150', rawName: 'Air Freight', currency: 'USD', unitPrice: 5.0, quantity: 150, unit: 'per_kg', billedAmount: 750 },
        { id: 'fsc-18', rawName: 'Air FSC', currency: 'USD', unitPrice: 0.9, quantity: 150, unit: 'per_kg', billedAmount: 135 },
      ],
    })
    expect(cleanAir.findings.some((f) => f.category === 'air_surcharge')).toBe(false)
  })

  it('filterAuditReportByFindingIds accurately recalculates deduplicated hard savings when findings are unchecked', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const full = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    // Selecting empty set -> 0 disputed, payable equals total billed
    const none = filterAuditReportByFindingIds(full, new Set())
    expect(none.totalHardDisputedMinor).toBe(0)
    expect(none.auditedPayableMinor).toBe(full.totalBilledMinor)
    expect(none.findings).toHaveLength(0)

    // Selecting only 1 finding reduces disputable amount accurately without mutating original
    const firstHard = full.findings.find((f) => !f.isAdvisory && f.disputedAmountMinor > 0)!
    const partial = filterAuditReportByFindingIds(full, new Set([firstHard.id]))
    expect(partial.findings).toHaveLength(1)
    expect(partial.totalHardDisputedMinor).toBeGreaterThan(0)
    expect(partial.totalHardDisputedMinor).toBeLessThan(full.totalHardDisputedMinor)
    expect(partial.auditedPayableMinor).toBe(full.totalBilledMinor - partial.totalHardDisputedMinor)
  })

  it('computeLandedCostAllocation calculates exact BigInt per-unit, per-CBM, per-KG & gross margin protection', () => {
    const alloc = computeLandedCostAllocation({
      currency: 'CNY',
      totalBilledMinor: 5000000, // 50,000 CNY billed
      auditedPayableMinor: 4000000, // 40,000 CNY audited -> 10,000 CNY saved
      cargoValueMajor: 500000, // 500,000 CNY cargo -> +2.00% margin protected!
      unitCount: 1000,
      volumeCbm: 20,
      grossWeightKg: 8000,
    })

    expect(alloc.savedMinor).toBe(1000000)
    expect(alloc.freightToValueBeforePct).toBe(10)
    expect(alloc.freightToValueAfterPct).toBe(8)
    expect(alloc.grossMarginProtectedPct).toBe(2)
    expect(alloc.costPerUnitBeforeMinor).toBe(5000) // 50.00 CNY
    expect(alloc.costPerUnitAfterMinor).toBe(4000) // 40.00 CNY
    expect(alloc.savingPerUnitMinor).toBe(1000) // 10.00 CNY saved/unit
    expect(alloc.costPerCbmAfterMinor).toBe(200000) // 2,000.00 CNY/CBM
    expect(alloc.costPerKgAfterMinor).toBe(500) // 5.00 CNY/KG
  })

  it('round-trips a rate-card-only zero-server #fl-rules=gz. share link cleanly', async () => {
    const hash = await encodeRuleShareHash(
      {},
      '2026 公司签约货代协议库',
      DEFAULT_CONTRACT_RATE_CARDS,
    )
    expect(hash.startsWith('#fl-rules=gz.')).toBe(true)

    const decoded = await decodeRuleShareHash(hash, DEFAULT_RULES_PACK)
    expect(decoded).not.toBeNull()
    expect(decoded!.valid).toBe(true)
    expect(decoded!.includedKinds).toEqual([])
    expect(decoded!.validRateCards).toHaveLength(3)
    expect(decoded!.bundle?.teamNote).toBe('2026 公司签约货代协议库')
  })
})
