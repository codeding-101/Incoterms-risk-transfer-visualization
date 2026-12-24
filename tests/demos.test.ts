import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { calculateDD } from '@/domain/dd/ddCalculator'

describe('Built-in realistic trainwreck demo scenarios', () => {
  it('Demo 1 (FOB Shenzhen LCL) detects gouging, duplicate DOC/BL, FX markup, and DTHC boundary error', () => {
    const demo1 = DEMO_SCENARIOS.find((d) => d.id === 'demo-szx-lcl-fob')!
    const report = runFreightAudit({
      shipment: demo1.shipment,
      billItems: demo1.billItems,
      quoteItems: demo1.quoteItems,
    })

    const categories = new Set(report.findings.map((f) => f.category))
    expect(categories.has('benchmark')).toBe(true)
    expect(categories.has('duplicate')).toBe(true)
    expect(categories.has('fx')).toBe(true)
    expect(categories.has('incoterm')).toBe(true)
    expect(report.totalHardDisputedMinor).toBeGreaterThan(400000) // > 4,000 CNY recoverable
    expect(report.auditedPayableMinor).toBe(report.totalBilledMinor - report.totalHardDisputedMinor)
  })

  it('Demo 2 (CIF Ningbo 3x40HQ) detects All-In overlap, per-BL unit mismatch, quote variance, and FX markup', () => {
    const demo2 = DEMO_SCENARIOS.find((d) => d.id === 'demo-ngb-fcl-cif')!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    const categories = new Set(report.findings.map((f) => f.category))
    expect(categories.has('duplicate')).toBe(true)
    expect(categories.has('unit')).toBe(true)
    expect(categories.has('quote')).toBe(true)
    expect(categories.has('fx')).toBe(true)
    expect(report.totalHardDisputedMinor).toBeGreaterThan(1000000) // > 10,000 CNY recoverable
    expect(report.auditedPayableMinor).toBe(report.totalBilledMinor - report.totalHardDisputedMinor)
  })

  it('Demo 3 (CIF USLAX Buyer + D&D) detects CISF trap, arithmetic error, and $1,335 D&D overcharge', () => {
    const demo3 = DEMO_SCENARIOS.find((d) => d.id === 'demo-lax-dd-buyer')!
    const report = runFreightAudit({
      shipment: demo3.shipment,
      billItems: demo3.billItems,
      quoteItems: demo3.quoteItems,
    })

    expect(report.findings.some((f) => f.category === 'arithmetic')).toBe(true)
    expect(report.findings.some((f) => f.category === 'incoterm')).toBe(true)
    // Row 1 (Import Customs Clearance) belongs to buyer under CIF and must NOT be flagged
    expect(report.findings.some((f) => f.lineItemId === 'lax-1')).toBe(false)
    expect(demo3.ddSample).toBeDefined()

    const dd = calculateDD(demo3.ddSample!)
    expect(dd.strictTotalMinor).toBe(140000)
    expect(dd.auditedTotalMinor).toBe(86500)
    expect(dd.overchargeVsBilledMinor).toBe(133500)
  })
})
