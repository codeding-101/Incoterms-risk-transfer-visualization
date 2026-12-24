import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { DEFAULT_RULES_PACK } from '@/rules'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { DD_BATCH_DEMO_ROWS, DD_BATCH_PASTE_SAMPLE } from '@/demos/ddBatchDemo'
import { normalizeCarrierDate, parseDDBatchText } from '@/importers/ddBatchParser'
import { buildDDBatchDisputeText, buildDDBatchDisputeWorkbook } from '@/exporters/ddBatchExport'
import { decodeRuleShareHash, encodeRuleShareHash } from '@/storage/shareLink'
import { buildWorkspaceBackup, restoreWorkspaceBackup } from '@/storage/workspaceBackup'

describe('Phase 9: R9 LCL Trap, Multi-Container D&D Batch & Zero-Server Team Share', () => {
  it('R9 detects seller negative/zero LCL ocean freight kickback warning without false positives on normal freight', () => {
    const trapReport = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 4,
        settlementCurrency: 'USD',
        benchmarkFxRates: { CNY: 0.14 },
      },
      billItems: [
        {
          id: 'of-neg',
          rawName: 'Ocean Freight (LCL Promo)',
          currency: 'USD',
          unitPrice: -15,
          quantity: 4,
          unit: 'per_cbm',
          billedAmount: -60,
        },
      ],
    })

    const r9 = trapReport.findings.find((f) => f.category === 'lcl_trap')
    expect(r9).toBeDefined()
    expect(r9!.severity).toBe('warning')
    expect(r9!.titleZh).toContain('负海运费')

    // Normal $65/CBM freight must NOT trigger R9
    const cleanReport = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 4,
        settlementCurrency: 'USD',
        benchmarkFxRates: { CNY: 0.14 },
      },
      billItems: [
        {
          id: 'of-ok',
          rawName: 'Ocean Freight',
          currency: 'USD',
          unitPrice: 65,
          quantity: 4,
          unit: 'per_cbm',
          billedAmount: 260,
        },
      ],
    })
    expect(cleanReport.findings.some((f) => f.category === 'lcl_trap')).toBe(false)
  })

  it('R9 + R7 catch disguised split LCL destination rip-off in Demo 4 without flagging reasonable LCL arrival bills', () => {
    const demo4 = DEMO_SCENARIOS.find((d) => d.id === 'demo-rtm-lcl-trap')!
    expect(demo4).toBeDefined()
    const report = runFreightAudit({
      shipment: demo4.shipment,
      billItems: demo4.billItems,
    })

    const r9 = report.findings.find((f) => f.category === 'lcl_trap')
    expect(r9).toBeDefined()
    expect(r9!.severity).toBe('error')
    expect(r9!.disputedAmountMinor).toBeGreaterThan(70000) // > EUR 700 over healthy ceiling
    expect(r9!.relatedLineItemIds?.length).toBe(3) // 4 destination_local charges aggregated

    // R7 also catches inflated 6.5 CBM vs actual 5.0 CBM
    expect(report.findings.some((f) => f.category === 'weight_volume')).toBe(true)

    // Reasonable 3 CBM import ($315 total <= $95*3 + $65 = $350 cap) produces zero R9 false positives
    const cleanBuyer = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'buyer',
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        blCount: 1,
        volumeCbm: 3,
        settlementCurrency: 'USD',
        benchmarkFxRates: {},
      },
      billItems: [
        { id: 'c1', rawName: 'DTHC', currency: 'USD', unitPrice: 35, quantity: 3, unit: 'per_cbm', billedAmount: 105 },
        { id: 'c2', rawName: 'Destination CFS', currency: 'USD', unitPrice: 45, quantity: 3, unit: 'per_cbm', billedAmount: 135 },
        { id: 'c3', rawName: 'D/O Fee', currency: 'USD', unitPrice: 75, quantity: 1, unit: 'per_bl', billedAmount: 75 },
      ],
    })
    expect(cleanBuyer.findings.some((f) => f.category === 'lcl_trap')).toBe(false)
  })

  it('normalizes carrier dates and parses pasted multi-container D&D tables accurately', () => {
    expect(normalizeCarrierDate('2026/5/21')).toBe('2026-05-21')
    expect(normalizeCarrierDate('05/21/2026')).toBe('2026-05-21')
    expect(normalizeCarrierDate('21/05/2026')).toBe('2026-05-21')
    expect(normalizeCarrierDate('20260521')).toBe('2026-05-21')
    expect(normalizeCarrierDate('46163')).toBe('2026-05-21') // Excel serial date

    const parsed = parseDDBatchText(DD_BATCH_PASTE_SAMPLE)
    expect(parsed).toHaveLength(4)
    expect(parsed[0]?.containerNo).toBe('MSCU4829103')
    expect(parsed[0]?.availableDate).toBe('2026-05-25')
    expect(parsed[0]?.billedAmount).toBe(2200)
    expect(parsed[1]?.availableDate).toBeUndefined()
    expect(parsed[1]?.billedAmount).toBe(690)

    // Headerless paste fallback
    const headerless = parseDDBatchText('COSU7192840  2026-05-21  2026-05-28  2026-06-01  $690.00')
    expect(headerless).toHaveLength(1)
    expect(headerless[0]?.containerNo).toBe('COSU7192840')
    expect(headerless[0]?.billedAmount).toBe(690)
  })

  it('calculates multi-container D&D batch totals, flags Memorial Day overbill, and exports bilingual letter + XLSX', async () => {
    const baseInput = getDefaultDDInput()
    const batch = calculateDDBatch(baseInput, [
      ...DD_BATCH_DEMO_ROWS,
      {
        id: 'bad-row',
        containerNo: 'BADU0000001',
        dischargeDate: '2026-06-10',
        gateOutFullDate: '2026-06-01', // inverted date
        emptyReturnDate: '2026-06-05',
        billedAmount: 500,
      },
    ])

    expect(batch.containerCount).toBe(5)
    expect(batch.invalidContainerCount).toBe(1)
    expect(batch.overbilledContainerCount).toBe(3)

    // MSCU5190342 was returned within working free time (Memorial Day skipped) -> strict = $0, full $690 recoverable!
    const cntr2 = batch.containers.find((c) => c.row.containerNo === 'MSCU5190342')!
    expect(cntr2.strictMinor).toBe(0)
    expect(cntr2.recoverableMinor).toBe(69000)
    expect(cntr2.status).toBe('overbilled')

    // MSCU7721095 was accurately billed $230 -> clean
    const cntr4 = batch.containers.find((c) => c.row.containerNo === 'MSCU7721095')!
    expect(cntr4.status).toBe('clean')
    expect(cntr4.recoverableMinor).toBe(0)

    expect(batch.totalRecoverableMinor).toBeGreaterThan(200000) // > $2,000 total recoverable

    // Bilingual dispute letter & 2-sheet XLSX export
    const letter = buildDDBatchDisputeText(batch, { templateName: 'LA/LB 40HQ', blNo: 'MSCUUSLAX260521' }, 'bilingual')
    expect(letter).toContain('MSCU4829103')
    expect(letter).toContain('MSCU5190342')
    expect(letter).toContain('FMC 46 CFR Part 541')

    const xlsxBlob = await buildDDBatchDisputeWorkbook(batch, { templateName: 'LA/LB 40HQ' })
    expect(xlsxBlob.size).toBeGreaterThan(3000)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await xlsxBlob.arrayBuffer())
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Container D&D Audit',
      'Day-by-Day Calendar Proof',
    ])
  })

  it('round-trips zero-server gzip URL #hash team rule share links and rejects tampered payloads', async () => {
    const customPorts = structuredClone(DEFAULT_RULES_PACK.portBenchmarks)
    customPorts.version = '1.3.0-team-custom'
    customPorts.ports.CNSHA!.benchmarks['40HQ'].origin_thc!.max = 1250

    const hash = await encodeRuleShareHash(
      { portBenchmarks: customPorts },
      '2026 华东美线公司协议标准',
    )
    expect(hash.startsWith('#fl-rules=gz.')).toBe(true)

    const decoded = await decodeRuleShareHash(hash, DEFAULT_RULES_PACK)
    expect(decoded).not.toBeNull()
    expect(decoded!.valid).toBe(true)
    expect(decoded!.includedKinds).toEqual(['portBenchmarks'])
    expect(decoded!.bundle?.teamNote).toBe('2026 华东美线公司协议标准')
    expect(decoded!.validOverrides.portBenchmarks?.ports.CNSHA?.benchmarks['40HQ'].origin_thc?.max).toBe(1250)

    // Tampered / broken hash is cleanly rejected
    const bad = await decodeRuleShareHash('#fl-rules=gz.NOT_VALID_GZIP!!!', DEFAULT_RULES_PACK)
    expect(bad?.valid).toBe(false)
    expect(bad?.issues.length).toBeGreaterThan(0)
  })

  it('builds and restores a full local workspace backup snapshot cleanly', async () => {
    const customPorts = structuredClone(DEFAULT_RULES_PACK.portBenchmarks)
    customPorts.version = '1.3.0-backup-test'
    const snapshot = await buildWorkspaceBackup({ portBenchmarks: customPorts })
    expect(snapshot.schema).toBe('freightlint-workspace-backup')
    expect(snapshot.version).toBe(1)

    const restored = await restoreWorkspaceBackup(JSON.stringify(snapshot))
    expect(restored.ruleOverrideKinds).toEqual(['portBenchmarks'])
    expect(restored.customRuleOverrides.portBenchmarks?.version).toBe('1.3.0-backup-test')

    await expect(restoreWorkspaceBackup('{"schema":"wrong"}')).rejects.toThrow()
  })
})
