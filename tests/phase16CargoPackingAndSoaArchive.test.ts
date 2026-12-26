import { describe, expect, it } from 'vitest'
import { computeCargoPackingMetrics } from '@/domain/primitives/cargoMetrics'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import {
  clearLedgerRecords,
  createLedgerRecord,
  ledgerRecordsToPriorRefs,
  listLedgerRecords,
  saveLedgerRecord,
} from '@/storage/auditLedger'

describe('Phase 16 (v2.0): Cargo Packing / CBM / Chargeable Weight & SOA Batch Archive', () => {
  it('computes exact carton CBM, IATA ÷6000 vs Express ÷5000 chargeable weight, and dense vs volumetric LCL W/M', () => {
    const empty = computeCargoPackingMetrics([])
    expect(empty.totalPieces).toBe(0)
    expect(empty.totalVolumeCbm).toBe(0)
    expect(empty.containerFit.recommendedMode).toBe('LCL')

    // Volumetric carton: 20 x (60x40x45 cm = 0.108 CBM) = 2.16 CBM, 20 x 8.5 kg = 170 kg
    const vol = computeCargoPackingMetrics([
      {
        id: 'c1',
        label: 'Box A',
        lengthCm: 60,
        widthCm: 40,
        heightCm: 45,
        unitWeightKg: 8.5,
        quantity: 20,
      },
    ])
    expect(vol.totalPieces).toBe(20)
    expect(vol.totalVolumeCbm).toBe(2.16)
    expect(vol.totalGrossWeightKg).toBe(170)
    expect(vol.iataVolumetricKg).toBe(360) // 2.16 * 1000 / 6 = 360.0
    expect(vol.expressVolumetricKg).toBe(432) // 2.16 * 200 = 432.0
    expect(vol.airChargeableIataKg).toBe(360)
    expect(vol.airChargeableExpressKg).toBe(432)
    expect(vol.expressDivisorExtraKg).toBe(72)
    expect(vol.lclChargeableRt).toBe(2.16)
    expect(vol.isVolumetricCargo).toBe(true)
    expect(vol.containerFit.recommendedMode).toBe('LCL')

    // Heavy dense cargo: 10 x (50x50x40 cm = 0.1 CBM) = 1.0 CBM, 10 x 250 kg = 2500 kg -> 2.5 RT
    const heavy = computeCargoPackingMetrics(
      [
        {
          id: 'h1',
          label: 'Steel Parts',
          lengthCm: 50,
          widthCm: 50,
          heightCm: 40,
          unitWeightKg: 250,
          quantity: 10,
        },
      ],
      { lclRatioKgPerCbm: 1000 },
    )
    expect(heavy.totalVolumeCbm).toBe(1)
    expect(heavy.totalGrossWeightKg).toBe(2500)
    expect(heavy.lclChargeableRt).toBe(2.5)
    expect(heavy.isVolumetricCargo).toBe(false)
    expect(heavy.airChargeableIataKg).toBe(2500)
    expect(heavy.expressDivisorExtraKg).toBe(0)
  })

  it('recommends 20GP, 40GP, 40HQ, and Multi-40HQ container fits cleanly across capacity tiers', () => {
    const mk = (cbm: number, kg: number) =>
      computeCargoPackingMetrics([
        {
          id: 't',
          label: 'Pallet',
          lengthCm: 100,
          widthCm: 100,
          heightCm: 100,
          unitWeightKg: kg / cbm,
          quantity: cbm,
        },
      ])

    // 18 CBM crosses 14 CBM LCL->20GP breakeven
    const fit20 = mk(18, 6000)
    expect(fit20.containerFit.recommendedMode).toBe('20GP')
    expect(fit20.containerFit.lclToFclTip).toBe(true)
    expect(fit20.containerFit.containerCount).toBe(1)

    const fit40 = mk(42, 12000)
    expect(fit40.containerFit.recommendedMode).toBe('40GP')
    expect(fit40.containerFit.containerCount).toBe(1)

    const fit40hq = mk(64, 18000)
    expect(fit40hq.containerFit.recommendedMode).toBe('40HQ')
    expect(fit40hq.containerFit.containerCount).toBe(1)

    const fitMulti = mk(140, 45000)
    expect(fitMulti.containerFit.recommendedMode).toBe('MULTI_40HQ')
    expect(fitMulti.containerFit.containerCount).toBe(3)
  })

  it('batch-archives Monthly SOA shipments into ledger and triggers R8 cross-month firewall next month', async () => {
    await clearLedgerRecords()

    const month1 = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
    })
    expect(month1.totalShipments).toBeGreaterThanOrEqual(4)

    for (const s of month1.shipments) {
      await saveLedgerRecord(
        createLedgerRecord({
          shipment: {
            ...s.shipment,
            shipmentRef: s.blNo,
            forwarderName: MONTHLY_SOA_DEMO.forwarderName,
          },
          billItems: s.billItems,
          quoteItems: [],
          report: s.report,
        }),
      )
    }

    const archived = await listLedgerRecords()
    expect(archived).toHaveLength(month1.totalShipments)

    // Next month forwarder re-submits the first B/L inside a new SOA -> R8 MUST catch it!
    const priorRefs = ledgerRecordsToPriorRefs(archived)
    const reBilledBl = month1.shipments[0]!
    const month2 = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: reBilledBl.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      priorLedgerRefs: priorRefs,
    })

    const r8Hits = month2.shipments.flatMap((s) =>
      s.report.findings.filter((f) => f.ruleId === 'R8_PRIOR_LEDGER_DUP'),
    )
    expect(r8Hits.length).toBeGreaterThan(0)
    await clearLedgerRecords()
  })
})
