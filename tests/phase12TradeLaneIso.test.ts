import { describe, expect, it } from 'vitest'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  computeIso6346CheckDigit,
  validateIsoContainerNo,
} from '@/domain/primitives/isoContainer'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import { parseDDBatchRowsFromTable } from '@/importers/ddBatchParser'
import {
  buildSampleDDBatchXlsxBlob,
  buildSampleSoaXlsxBlob,
} from '@/importers/sampleFiles'

describe('Phase 12: R12 Trade-Lane Geo Audit, ISO 6346 Check Digit & Sample XLSX Builders', () => {
  it('R12 catches wrong-lane security filings, phantom Red Sea surcharges on USWC, and ORC at Shanghai', () => {
    const report = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 2,
        blCount: 1,
        originPortCode: 'CNSHA',
        destinationRegion: 'US_WEST',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: [
        { id: 'tl-1', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl', billedAmount: 35 }, // Valid on US_WEST
        { id: 'tl-2', rawName: 'ENS 欧线申报费', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl', billedAmount: 35 }, // WRONG on US_WEST!
        { id: 'tl-3', rawName: 'Red Sea Surcharge 红海附加费', currency: 'USD', unitPrice: 350, quantity: 2, unit: 'per_container', billedAmount: 700 }, // PHANTOM on US_WEST!
        { id: 'tl-4', rawName: 'ORC 原产地收货费', currency: 'CNY', unitPrice: 1200, quantity: 2, unit: 'per_container', billedAmount: 2400 }, // South-China ORC at CNSHA!
      ],
    })

    const r12 = report.findings.filter((f) => f.category === 'trade_lane')
    expect(r12).toHaveLength(3)
    expect(r12.some((f) => f.id === 'R12_FILING_tl-2' && f.severity === 'error')).toBe(true)
    expect(r12.some((f) => f.id === 'R12_WRS_tl-3' && f.severity === 'warning')).toBe(true)
    expect(r12.some((f) => f.id === 'R12_ORC_PORT_tl-4' && f.isAdvisory === true)).toBe(true)
    // Legitimate US AMS must NOT be flagged
    expect(r12.some((f) => f.lineItemId === 'tl-1')).toBe(false)

    // Legitimate Europe route with ENS + Red Sea surcharge + Shenzhen ORC triggers ZERO R12 findings
    const cleanEu = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNSZX',
        destinationRegion: 'EUROPE',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: [
        { id: 'eu-1', rawName: 'ENS 欧线申报费', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl', billedAmount: 35 },
        { id: 'eu-2', rawName: 'Red Sea Surcharge', currency: 'USD', unitPrice: 300, quantity: 1, unit: 'per_container', billedAmount: 300 },
        { id: 'eu-3', rawName: 'ORC', currency: 'CNY', unitPrice: 1100, quantity: 1, unit: 'per_container', billedAmount: 1100 },
      ],
    })
    expect(cleanEu.findings.some((f) => f.category === 'trade_lane')).toBe(false)
  })

  it('validates official ISO 6346 container check digits (including mod-11=10 -> 0) and detects carrier BIC prefixes', () => {
    // Official ISO 6346 standard example: CSQU3054383
    expect(computeIso6346CheckDigit('CSQU305438')).toBe(3)
    const official = validateIsoContainerNo('CSQU3054383')
    expect(official.formatValid).toBe(true)
    expect(official.checkDigitValid).toBe(true)

    // Valid MSC container & carrier hint
    const validMsc = validateIsoContainerNo('MSCU 519034-2')
    expect(validMsc.formatValid).toBe(true)
    expect(validMsc.checkDigitValid).toBe(true)
    expect(validMsc.carrierHint).toBe('MSC')

    // Remainder 10 -> check digit 0 (MSCU6044810)
    expect(computeIso6346CheckDigit('MSCU604481')).toBe(0)
    expect(validateIsoContainerNo('MSCU6044810').checkDigitValid).toBe(true)

    // Mistyped check digit caught with exact expected digit
    const typo = validateIsoContainerNo('MSCU4829103')
    expect(typo.formatValid).toBe(true)
    expect(typo.checkDigitValid).toBe(false)
    expect(typo.expectedCheckDigit).toBe(4)

    // Malformed format rejected cleanly
    expect(validateIsoContainerNo('BAD123').formatValid).toBe(false)
    expect(() => computeIso6346CheckDigit('BAD')).toThrow()
  })

  it('generates downloadable SOA and D&D Batch sample .xlsx templates that round-trip cleanly through local parsers', async () => {
    const soaBlob = await buildSampleSoaXlsxBlob()
    expect(soaBlob.size).toBeGreaterThan(2500)
    const soaSheets = await parseXlsxBuffer(await soaBlob.arrayBuffer())
    expect(soaSheets).toHaveLength(1)
    expect(soaSheets[0]!.rows.length).toBeGreaterThan(15)

    const ddBlob = await buildSampleDDBatchXlsxBlob()
    expect(ddBlob.size).toBeGreaterThan(2500)
    const ddSheets = await parseXlsxBuffer(await ddBlob.arrayBuffer())
    expect(ddSheets).toHaveLength(1)
    const parsedContainers = parseDDBatchRowsFromTable(ddSheets[0]!.rows)
    expect(parsedContainers).toHaveLength(4)
    expect(parsedContainers[0]?.containerNo).toBe('MSCU4829103')
  })
})
