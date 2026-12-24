import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { calculateDD } from '@/domain/dd/ddCalculator'
import {
  buildDDInputFromTemplate,
  DISPUTE_REASONS,
  getDefaultDDInput,
  getDisputeReasonMeta,
} from '@/domain/dd/ddTemplates'

describe('D&D reference templates & workbench helper conversions', () => {
  it('builds valid DDCalculationInput for every built-in carrier/port template and evaluates cleanly', () => {
    for (const template of DEFAULT_RULES_PACK.ddTariffs.templates) {
      const input = buildDDInputFromTemplate(template, {
        dischargeDate: '2026-05-21',
        gateOutFullDate: '2026-06-02',
        emptyReturnDate: '2026-06-09',
        containerCount: 2,
        billedAmount: 5000,
      })
      const result = calculateDD(input)
      expect(result.mode).toBe(template.mode)
      expect(result.currency).toBe(template.currency)
      expect(result.containerCount).toBe(2)
      expect(result.days.length).toBeGreaterThan(0)
      expect(result.strictTotalMinor).toBeGreaterThan(0)
    }
  })

  it('produces the default USLAX 40HQ dispute scenario saving exactly $1,335 vs $2,200 billed', () => {
    const def = getDefaultDDInput()
    const res = calculateDD(def)
    expect(res.strictTotalMinor).toBe(140000)
    expect(res.auditedTotalMinor).toBe(86500)
    expect(res.disputeSavingsMinor).toBe(53500)
    expect(res.overchargeVsBilledMinor).toBe(133500)
  })

  it('resolves bilingual dispute reason metadata cleanly', () => {
    expect(DISPUTE_REASONS.length).toBeGreaterThanOrEqual(7)
    const meta = getDisputeReasonMeta('no_appointment_slot')
    expect(meta.shortZh).toBe('无预约号')
    expect(meta.shortEn).toBe('No Slot')
  })
})
