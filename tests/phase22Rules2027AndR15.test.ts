import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { validateRulePackJson } from '@/rules/rulePackValidator'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  evaluateContractRateCardMatch,
  matchContractRateCard,
  type ContractRateCard,
} from '@/domain/contracts/rateCardMatcher'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { buildDDInputFromTemplate } from '@/domain/dd/ddTemplates'

describe('Phase 22: 2027 Global Port Holidays, Destination Import Benchmarks, Contract Expiry & R15 Equipment Audit', () => {
  it('merges 2026+2027 port holidays automatically and calculates 40RF reefer D&D templates cleanly', () => {
    const presetKeys = Object.keys(DEFAULT_RULES_PACK.ddTariffs.holidayPresets)
    for (const key of [
      'US_PORT_2027',
      'NL_PORT_2027',
      'DE_PORT_2027',
      'GB_PORT_2027',
      'BE_PORT_2027',
      'SG_PORT_2027',
      'AU_PORT_2027',
      'CN_PORT_2027',
    ]) {
      expect(presetKeys).toContain(key)
    }

    // USLAX 40HQ template automatically merges 2027 US Memorial Day (2027-05-31)
    const usLaxTpl = DEFAULT_RULES_PACK.ddTariffs.templates.find(
      (t) => t.id === 'USLAX_IMPORT_40HQ_SEPARATE',
    )!
    const dd2027 = buildDDInputFromTemplate(usLaxTpl, {
      dischargeDate: '2027-05-27',
      gateOutFullDate: '2027-06-04',
      emptyReturnDate: '2027-06-10',
      containerCount: 1,
    })
    expect(dd2027.holidays).toContain('2027-05-31')
    const calc2027 = calculateDD(dd2027)
    const memorialDay = calc2027.days.find((d) => d.date === '2027-05-31')
    expect(memorialDay?.isHoliday).toBe(true)
    expect(memorialDay?.status).toBe('free_weekend_holiday')

    // 40RF reefer templates validate & compute higher daily tiers cleanly
    const rfLax = DEFAULT_RULES_PACK.ddTariffs.templates.find(
      (t) => t.id === 'USLAX_IMPORT_40RF_SEPARATE',
    )!
    const rfRtm = DEFAULT_RULES_PACK.ddTariffs.templates.find(
      (t) => t.id === 'NLRTM_IMPORT_40RF_COMBINED',
    )!
    expect(rfLax.containerType).toBe('40RF')
    expect(rfRtm.containerType).toBe('40RF')
    expect(calculateDD(buildDDInputFromTemplate(rfLax)).strictTotalMinor).toBeGreaterThan(200000)
    expect(calculateDD(buildDDInputFromTemplate(rfRtm)).strictTotalMinor).toBeGreaterThan(100000)
  })

  it('benchmarks buyer-side destination import charges (USLAX / NLRTM / 40RF / 40GP) via R6', () => {
    // All 6 destination ports validate cleanly under rulePackValidator
    const validation = validateRulePackJson(
      'portBenchmarks',
      DEFAULT_RULES_PACK.portBenchmarks,
      DEFAULT_RULES_PACK,
    )
    expect(validation.valid).toBe(true)
    for (const code of ['USLAX', 'USNYC', 'NLRTM', 'DEHAM', 'GBFXT', 'AUMEL']) {
      expect(DEFAULT_RULES_PACK.portBenchmarks.ports[code]?.role).toBe('destination')
    }

    // CIF buyer at USLAX billed inflated DTHC ($1,100 vs $780 max) & PierPass ($220 vs $125 max)
    const report = runFreightAudit({
      shipment: {
        shipmentRef: 'USLAX-IMP-2027-01',
        incoterm: 'CIF',
        userRole: 'buyer',
        transportMode: 'FCL',
        containerSize: '40GP', // exercises 40GP -> 40HQ fallback
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNSHA',
        destinationPortCode: 'USLAX',
        destinationRegion: 'US_WEST',
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        {
          id: 'imp-1',
          rawName: 'Destination THC (DTHC)',
          currency: 'USD',
          unitPrice: 1100,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 1100,
        },
        {
          id: 'imp-2',
          rawName: 'PierPass TMF Fee',
          currency: 'USD',
          unitPrice: 220,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 220,
        },
        {
          id: 'imp-3',
          rawName: 'Destination Delivery Order (D/O)',
          currency: 'USD',
          unitPrice: 95,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 95,
        },
      ],
    })

    const benchFindings = report.findings.filter((f) => f.category === 'benchmark')
    expect(benchFindings).toHaveLength(2)
    expect(benchFindings.every((f) => f.evidence?.portCode === 'USLAX')).toBe(true)
    expect(benchFindings.every((f) => f.evidence?.portRole === 'destination')).toBe(true)
    // DTHC excess = 1100 - 780 = 320 USD (32000 minor), PierPass excess = 220 - 125 = 95 USD (9500 minor)
    expect(benchFindings.find((f) => f.lineItemId === 'imp-1')?.disputedAmountMinor).toBe(32000)
    expect(benchFindings.find((f) => f.lineItemId === 'imp-2')?.disputedAmountMinor).toBe(9500)
  })

  it('enforces Contract Rate Card validity dates & destinationRegion scope and surfaces expired cards in SOA', () => {
    const cards: ContractRateCard[] = [
      {
        id: 'card-uswc-2026',
        name: '2026 美西 40HQ 合约',
        forwarderName: 'Pacific Link Freight',
        originPortCode: 'CNNGB',
        destinationRegion: 'US_WEST',
        transportMode: 'FCL',
        containerSize: '40HQ',
        validFrom: '2026-01-01',
        validTo: '2026-12-31',
        updatedAt: '2026-01-01T00:00:00.000Z',
        items: [
          { id: 'c1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, unit: 'per_container' },
        ],
      },
    ]

    const baseShip = {
      forwarderName: 'Pacific Link Freight',
      incoterm: 'CIF' as const,
      userRole: 'seller' as const,
      transportMode: 'FCL' as const,
      containerSize: '40HQ' as const,
      containerCount: 1,
      blCount: 1,
      originPortCode: 'CNNGB',
      destinationRegion: 'US_WEST' as const,
      settlementCurrency: 'CNY' as const,
      benchmarkFxRates: { USD: 7.15 },
    }

    // Active within 2026
    expect(matchContractRateCard({ ...baseShip, shipmentDate: '2026-06-15' }, cards)?.id).toBe(
      'card-uswc-2026',
    )

    // Wrong destination lane (EUROPE vs US_WEST) must NOT match
    const wrongLane = evaluateContractRateCardMatch(
      { ...baseShip, destinationRegion: 'EUROPE', shipmentDate: '2026-06-15' },
      cards,
    )
    expect(wrongLane.matchedCard).toBeNull()
    expect(wrongLane.expiredCandidate).toBeNull()

    // Expired in 2027 (after validTo) and before validFrom -> skipped with expiredCandidate populated
    const expired2027 = evaluateContractRateCardMatch(
      { ...baseShip, shipmentDate: '2027-01-10' },
      cards,
    )
    expect(expired2027.matchedCard).toBeNull()
    expect(expired2027.expiredCandidate?.id).toBe('card-uswc-2026')

    const beforeValidFrom = evaluateContractRateCardMatch(
      { ...baseShip, shipmentDate: '2025-12-20' },
      cards,
    )
    expect(beforeValidFrom.matchedCard).toBeNull()
    expect(beforeValidFrom.expiredCandidate?.id).toBe('card-uswc-2026')

    // Surfaced on BatchShipmentAuditItem in Monthly SOA
    const soa = runBatchSoaAudit({
      defaultShipment: { ...baseShip, shipmentDate: '2027-01-10' },
      contractRateCards: cards,
      billItems: [
        {
          id: 'b1',
          blNo: 'BL-2027-01',
          rawName: 'Ocean Freight',
          currency: 'USD',
          unitPrice: 2600,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 2600,
        },
      ],
    })
    expect(soa.matchedContractShipments).toBe(0)
    expect(soa.shipments[0]?.expiredRateCardName).toBe('2026 美西 40HQ 合约')
  })

  it('catches R15 dry-cargo reefer surcharges, invalid ISO 6346 container check digits, mixed-container over-counts & cross-B/L duplicate containers', () => {
    // 1. Dry 40HQ billed Reefer Plug-in + PTI + bad ISO check digit + malformed container + mixed over-count
    const dryReport = runFreightAudit({
      shipment: {
        shipmentRef: 'R15-DRY-01',
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 3,
        containerBreakdown: { '20GP': 1, '40HQ': 2 },
        blCount: 1,
        originPortCode: 'CNNGB',
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        {
          id: 'r15-1',
          rawName: 'Reefer Plug-in Electricity Fee',
          currency: 'USD',
          unitPrice: 350,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 350,
          containerNo: 'CSQU3054383', // valid ISO 6346 check digit (3) -> no ISO warning
        },
        {
          id: 'r15-2',
          rawName: 'Reefer PTI Fee',
          currency: 'USD',
          unitPrice: 120,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 120,
          containerNo: 'CSQU3054389', // invalid check digit (got 9, expected 3)
        },
        {
          id: 'r15-3',
          rawName: 'Origin THC',
          currency: 'USD',
          unitPrice: 160,
          quantity: 4, // exceeds mixed breakdown total of 3 (1x20GP + 2x40HQ)
          unit: 'per_container',
          billedAmount: 640,
          containerNo: 'BAD123', // malformed ISO format
        },
      ],
    })

    const r15Findings = dryReport.findings.filter(
      (f) => f.ruleId === 'R15_EQUIPMENT_AND_CONTAINER_AUDIT',
    )
    expect(r15Findings.some((f) => f.id === 'R15_DRY_REEFER_r15-1')).toBe(true)
    expect(r15Findings.some((f) => f.id === 'R15_DRY_REEFER_r15-2')).toBe(true)
    expect(r15Findings.some((f) => f.id === 'R15_ISO_CNTR_r15-1')).toBe(false) // valid CSQU3054383
    expect(r15Findings.some((f) => f.id === 'R15_ISO_CNTR_r15-2')).toBe(true)
    expect(r15Findings.some((f) => f.id === 'R15_ISO_CNTR_r15-3')).toBe(true)
    const mixedHit = r15Findings.find((f) => f.id === 'R15_MIXED_QTY_r15-3')
    expect(mixedHit).toBeDefined()
    expect(mixedHit!.disputedAmountMinor).toBe(16000) // 1 excess container * $160

    // 2. Actual 40RF reefer shipment MUST NOT trigger false dry-reefer error
    const reeferReport = runFreightAudit({
      shipment: {
        shipmentRef: 'R15-RF-01',
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40RF',
        containerCount: 1,
        blCount: 1,
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        {
          id: 'rf-1',
          rawName: 'Reefer Plug-in Fee',
          currency: 'USD',
          unitPrice: 350,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 350,
          containerNo: 'CSQU3054383',
        },
      ],
    })
    expect(
      reeferReport.findings.some((f) => f.ruleId === 'R15_EQUIPMENT_AND_CONTAINER_AUDIT'),
    ).toBe(false)

    // 3. Monthly SOA cross-B/L duplicate container billing check
    const soaDupCntr = runBatchSoaAudit({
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
      billItems: [
        {
          id: 's1',
          blNo: 'BL-001',
          containerNo: 'CSQU3054383',
          rawName: 'Origin THC',
          currency: 'CNY',
          unitPrice: 1150,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 1150,
        },
        {
          id: 's2',
          blNo: 'BL-002',
          containerNo: 'CSQU3054383',
          rawName: 'Origin THC',
          currency: 'CNY',
          unitPrice: 1150,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 1150,
        },
      ],
    })
    const bl2 = soaDupCntr.shipments.find((s) => s.blNo === 'BL-002')!
    expect(bl2.report.findings.some((f) => f.id === 'R15_SOA_DUP_CNTR_s2')).toBe(true)
    expect(bl2.report.totalHardDisputedMinor).toBe(115000)
    expect(soaDupCntr.totalHardDisputedMinor).toBe(115000)
  })
})
