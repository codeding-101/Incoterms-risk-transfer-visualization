import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { applyAllQuickFixes, getFixableFindings } from '@/domain/audit/quickFix'

describe('Phase 18 (v2.2): Batch Quick-Fix Engine & Professional Remediation', () => {
  it('identifies and cleanly applies all deterministic R1/R2/R3/R5 Quick-Fixes in one atomic pass on Demo 2', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const initial = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    const fixable = getFixableFindings(initial.findings, demo2.shipment, demo2.billItems)
    expect(fixable.length).toBeGreaterThanOrEqual(4)

    const { items: fixedItems, appliedCount } = applyAllQuickFixes(
      initial.findings,
      demo2.shipment,
      demo2.billItems,
    )
    expect(appliedCount).toBeGreaterThanOrEqual(4)
    expect(fixedItems.length).toBeLessThan(demo2.billItems.length) // removed All-In duplicate surcharges

    const after = runFreightAudit({
      shipment: demo2.shipment,
      billItems: fixedItems,
      quoteItems: demo2.quoteItems,
    })

    // Deterministic R1/R2/R3/R5 issues are completely resolved after batch Quick-Fix!
    expect(after.findings.some((f) => f.ruleId === 'R1_ARITHMETIC')).toBe(false)
    expect(after.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(false)
    expect(after.findings.some((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toBe(false)
    expect(after.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(false)
    expect(after.totalHardDisputedMinor).toBeLessThan(initial.totalHardDisputedMinor)
  })
})
