import { beforeEach, describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { calculateDD } from '@/domain/dd/ddCalculator'
import {
  clearLedgerRecords,
  computeLedgerAnalytics,
  createLedgerRecord,
  deleteLedgerRecord,
  listLedgerRecords,
  parseLedgerBackup,
  restoreLedgerBackup,
  saveLedgerRecord,
  serializeLedgerBackup,
} from '@/storage/auditLedger'

describe('Local Audit Ledger persistence, backup/restore, and multi-currency analytics', () => {
  beforeEach(async () => {
    await clearLedgerRecords()
  })

  it('saves, lists, deletes, and computes multi-currency safe forwarder & category analytics', async () => {
    const demo1 = DEMO_SCENARIOS[0]! // CNY, Apex Nominated
    const demo2 = DEMO_SCENARIOS[1]! // CNY, Pacific Link
    const demo3 = DEMO_SCENARIOS[2]! // USD + D&D

    const r1 = createLedgerRecord({
      shipment: demo1.shipment,
      billItems: demo1.billItems,
      quoteItems: demo1.quoteItems,
      report: runFreightAudit({ shipment: demo1.shipment, billItems: demo1.billItems, quoteItems: demo1.quoteItems }),
    })
    const r2 = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: runFreightAudit({ shipment: demo2.shipment, billItems: demo2.billItems, quoteItems: demo2.quoteItems }),
    })
    const r3 = createLedgerRecord({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      quoteItems: demo3.quoteItems,
      report: runFreightAudit({ shipment: demo3.shipment, billItems: demo3.billItems, quoteItems: demo3.quoteItems }),
      ddInput: demo3.ddSample,
      ddResult: calculateDD(demo3.ddSample!),
    })

    await saveLedgerRecord(r1)
    await saveLedgerRecord(r2)
    await saveLedgerRecord(r3)

    const all = await listLedgerRecords()
    expect(all).toHaveLength(3)

    const analytics = computeLedgerAnalytics(all)
    expect(analytics.totalAudits).toBe(3)
    // Currencies stay strictly separated (CNY vs USD)
    const cnyBucket = analytics.savingsByCurrency.find((s) => s.currency === 'CNY')
    const usdBucket = analytics.savingsByCurrency.find((s) => s.currency === 'USD')
    expect(cnyBucket?.auditCount).toBe(2)
    expect(cnyBucket?.totalHardSavedMinor).toBe(r1.totalHardDisputedMinor + r2.totalHardDisputedMinor)
    expect(usdBucket?.totalHardSavedMinor).toBe(r3.totalHardDisputedMinor)
    expect(usdBucket?.totalDDSavedMinor).toBe(133500)

    // Forwarder leaderboard sorted by highest caught savings
    expect(analytics.forwarderStats).toHaveLength(3)
    expect(analytics.forwarderStats[0]?.forwarderName).toBe(demo2.shipment.forwarderName)
    expect(analytics.categoryBreakdown.length).toBeGreaterThan(0)

    // Delete single record
    await deleteLedgerRecord(r1.id)
    expect(await listLedgerRecords()).toHaveLength(2)
  })

  it('serializes, validates, and restores full JSON ledger backups cleanly', async () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const rec = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: runFreightAudit({ shipment: demo2.shipment, billItems: demo2.billItems, quoteItems: demo2.quoteItems }),
    })
    await saveLedgerRecord(rec)

    const json = serializeLedgerBackup(await listLedgerRecords())
    await clearLedgerRecords()
    expect(await listLedgerRecords()).toHaveLength(0)

    const parsed = parseLedgerBackup(json)
    expect(parsed).toHaveLength(1)

    const restored = await restoreLedgerBackup(parsed, 'replace')
    expect(restored).toHaveLength(1)
    expect(restored[0]?.shipmentRef).toBe(demo2.shipment.shipmentRef)

    expect(() => parseLedgerBackup('{"app":"OtherApp","records":[]}')).toThrow()
  })
})
