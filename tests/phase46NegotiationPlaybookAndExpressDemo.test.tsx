import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  buildNegotiationPlaybook,
  evaluateCounterOffer,
} from '@/domain/audit/negotiationPlaybook'
import { applyAllQuickFixes } from '@/domain/audit/quickFix'
import { DisputeExportModal } from '@/ui/components/DisputeExportModal'
import { NegotiationPlaybookView } from '@/ui/components/NegotiationPlaybookView'

describe('Phase 46 (v4.9.0): Negotiation Playbook, Demo 8 Express & Rules Chunking', () => {
  it('builds line-capped 3-tier Negotiation Playbooks and grades counter-offers across all 4 verdicts', () => {
    const demo7 = DEMO_SCENARIOS.find((d) => d.id === 'demo-eu-surcharge-exam-r18-r20')!
    const report = runFreightAudit({ shipment: demo7.shipment, billItems: demo7.billItems })
    const playbook = buildNegotiationPlaybook(report, demo7.shipment)

    expect(playbook.floorCreditMinor).toBeGreaterThan(0)
    expect(playbook.targetCreditMinor).toBeGreaterThanOrEqual(playbook.floorCreditMinor)
    expect(playbook.stretchCreditMinor).toBeGreaterThan(playbook.targetCreditMinor)
    expect(playbook.stretchCreditMinor).toBeLessThanOrEqual(playbook.totalBilledMinor)
    expect(playbook.floorPayableMinor).toBe(playbook.totalBilledMinor - playbook.floorCreditMinor)
    expect(playbook.targetPayableMinor).toBe(playbook.totalBilledMinor - playbook.targetCreditMinor)
    expect(playbook.floorTactics.length).toBeGreaterThan(0)
    expect(playbook.stretchTactics.length).toBeGreaterThan(0)
    expect(playbook.evidenceStamp.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // 1. Reject below floor
    const belowFloor = evaluateCounterOffer(playbook, Math.max(0, playbook.floorCreditMinor - 200000))
    expect(belowFloor.verdict).toBe('reject_below_floor')
    expect(belowFloor.shortfallVsFloorMinor).toBeGreaterThan(0)
    expect(belowFloor.recommendedCounterCreditMinor).toBe(playbook.targetCreditMinor)
    expect(belowFloor.replyDraftZh).toContain('硬性错收底线不可折让')
    expect(belowFloor.replyDraftEn).toContain('Offer Declined')

    // 2. Accept above floor (between floor and target -> midpoint compromise)
    const midOffer = Math.round((playbook.floorCreditMinor + playbook.targetCreditMinor) / 2)
    if (playbook.targetCreditMinor > playbook.floorCreditMinor) {
      const aboveFloor = evaluateCounterOffer(playbook, midOffer)
      expect(aboveFloor.verdict).toBe('accept_above_floor')
      expect(aboveFloor.shortfallVsFloorMinor).toBe(0)
      expect(aboveFloor.shortfallVsTargetMinor).toBeGreaterThan(0)
      expect(aboveFloor.recommendedCounterCreditMinor).toBeGreaterThan(midOffer)
      expect(aboveFloor.replyDraftZh).toContain('终轮折中确认函')
      expect(aboveFloor.replyDraftEn).toContain('Final Compromise Proposal')
    }

    // 3. Accept excellent (>= target)
    const excellent = evaluateCounterOffer(playbook, playbook.targetCreditMinor)
    expect(excellent.verdict).toBe('accept_excellent')
    expect(excellent.recoveryVsTargetPct).toBe(100)
    expect(excellent.replyDraftZh).toContain('确认接受核减方案')
    expect(excellent.replyDraftEn).toContain('Credit Note Accepted')

    // 4. Clean bill
    const cleanReport = runFreightAudit({
      shipment: demo7.shipment,
      billItems: [demo7.billItems[0]!],
    })
    const cleanPlaybook = buildNegotiationPlaybook(cleanReport, demo7.shipment)
    const cleanEval = evaluateCounterOffer(cleanPlaybook, 0)
    expect(cleanEval.verdict).toBe('clean_bill')
    expect(cleanEval.headlineEn).toContain('Clean Invoice')
  })

  it('validates Demo 8 (Express DHL/FedEx) across R7, R17a/b/c/d, zero R1 percentage false positives & Quick-Fix', () => {
    const demo8 = DEMO_SCENARIOS.find((d) => d.id === 'demo-express-dhl-courier')!
    expect(demo8).toBeDefined()
    expect(demo8.shipment.transportMode).toBe('EXPRESS')

    // All 5 transport modes now represented across built-in DEMO_SCENARIOS
    const coveredModes = new Set(DEMO_SCENARIOS.map((s) => s.shipment.transportMode))
    expect(coveredModes).toEqual(new Set(['FCL', 'LCL', 'AIR', 'EXPRESS', 'RAIL']))

    const before = runFreightAudit({ shipment: demo8.shipment, billItems: demo8.billItems })
    expect(before.findings.some((f) => f.ruleId === 'R1_ARITHMETIC')).toBe(false)
    expect(before.findings.some((f) => f.ruleId === 'R7_CHARGEABLE_WEIGHT')).toBe(true)
    expect(before.findings.some((f) => f.id.startsWith('R17_EXP_FSC_'))).toBe(true)
    expect(before.findings.some((f) => f.id.startsWith('R17_EXP_DISB_NODUTY_'))).toBe(true)
    expect(before.findings.some((f) => f.id.startsWith('R17_EXP_MARITIME_'))).toBe(true)
    expect(before.findings.some((f) => f.id.startsWith('R17_EXP_VERIFY_'))).toBe(true)

    // Quick-Fix atomically removes R17 zero-duty disbursement & maritime THC
    const { items: fixedItems, appliedCount } = applyAllQuickFixes(
      before.findings,
      demo8.shipment,
      demo8.billItems,
    )
    expect(appliedCount).toBe(2)
    expect(fixedItems.some((i) => i.id === 'exp-3')).toBe(false)
    expect(fixedItems.some((i) => i.id === 'exp-4')).toBe(false)
    expect(fixedItems.find((i) => i.id === 'exp-2')?.billedAmount).toBe(2459.85) // FSC preserved
  })

  it('renders NegotiationPlaybookView and DisputeExportModal Negotiation tab cleanly in zh & en', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const playbook = buildNegotiationPlaybook(report, demo2.shipment)

    for (const locale of ['zh', 'en'] as const) {
      const viewHtml = renderToStaticMarkup(
        <NegotiationPlaybookView locale={locale} playbook={playbook} />,
      )
      expect(viewHtml).toContain(locale === 'zh' ? '强硬底线' : 'Mandatory Floor')
      expect(viewHtml).toContain(locale === 'zh' ? '推荐达成目标' : 'Recommended Target')
      expect(viewHtml).toContain(locale === 'zh' ? '复制还价话术' : 'Copy Counter Reply')

      const modalHtml = renderToStaticMarkup(
        <DisputeExportModal
          locale={locale}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          report={report}
          defaultIncludeDD={false}
          onClose={() => {}}
        />,
      )
      expect(modalHtml).toContain(locale === 'zh' ? '谈判底线/还价' : 'Negotiation')
    }
  })
})
