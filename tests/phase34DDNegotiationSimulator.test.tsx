import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { buildDDInputFromTemplate, getDefaultDDInput } from '@/domain/dd/ddTemplates'
import {
  buildNegotiationBriefText,
  compareTwoCarrierOffers,
  simulateFreeTimeNegotiation,
} from '@/domain/dd/ddNegotiationSimulator'
import { DDNegotiationSimulatorPanel } from '@/ui/components/dd/DDNegotiationSimulatorPanel'

describe('Phase 34: D&D Free-Time RFP Negotiation & Carrier Sensitivity Simulator', () => {
  it('simulates dwell-time sensitivity, dollar value per extra free day, and break-even dwells for separate and combined schedules', () => {
    const baseUsLax = getDefaultDDInput(DEFAULT_RULES_PACK) // USLAX separate 40HQ (USD)
    const sim = simulateFreeTimeNegotiation({
      baseInput: { ...baseUsLax, containerCount: 2 },
      demurrageSplitPct: 60,
      extensionTarget: 'demurrage',
      oceanFreightPremiumPerCntrMajor: 250, // +$500 total across 2 containers
    })

    expect(sim.currency).toBe('USD')
    expect(sim.containerCount).toBe(2)
    expect(sim.oceanPremiumTotalMinor).toBe(50000)
    expect(sim.rows).toHaveLength(7)
    expect(sim.extensionSummaries).toHaveLength(3) // +3d, +5d, +7d

    // Monotonicity: at 18d dwell, more extra free days always yields >= savings
    const row18 = sim.rows[sim.rows.length - 1]!
    const s3 = row18.extensions.find((e) => e.extraFreeDays === 3)!
    const s5 = row18.extensions.find((e) => e.extraFreeDays === 5)!
    const s7 = row18.extensions.find((e) => e.extraFreeDays === 7)!
    expect(s3.savingsVsBaseMinor).toBeGreaterThan(0)
    expect(s5.savingsVsBaseMinor).toBeGreaterThanOrEqual(s3.savingsVsBaseMinor)
    expect(s7.savingsVsBaseMinor).toBeGreaterThanOrEqual(s5.savingsVsBaseMinor)
    expect(s3.valuePerExtraFreeDayPerCntrMinor).toBeGreaterThan(15000) // > $150/day/cntr at USLAX!

    // Break-even dwell day exists for +5d against $250/cntr premium
    const sum5 = sim.extensionSummaries.find((s) => s.extraFreeDays === 5)!
    expect(sum5.breakEvenDwellDays).not.toBeNull()
    expect(sim.evidenceStamp.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // Combined mode simulation (Rotterdam combined EUR) + Detention/Both targets
    const rtmTpl = DEFAULT_RULES_PACK.ddTariffs.templates.find((t) => t.mode === 'combined')!
    const rtmInput = buildDDInputFromTemplate(rtmTpl, { containerCount: 1 }, DEFAULT_RULES_PACK)
    const combinedSim = simulateFreeTimeNegotiation({
      baseInput: rtmInput,
      oceanFreightPremiumPerCntrMajor: 0,
    })
    expect(combinedSim.mode).toBe('combined')
    expect(combinedSim.extensionSummaries[0]!.maxSavingsMinor).toBeGreaterThan(0)

    const bothSim = simulateFreeTimeNegotiation({
      baseInput: baseUsLax,
      extensionTarget: 'both',
    })
    expect(bothSim.extensionSummaries[2]!.maxSavingsMinor).toBeGreaterThan(s7.savingsVsBaseMinor / 2)

    // Bilingual RFP negotiation brief
    const zhBrief = buildNegotiationBriefText(sim, 'USLAX 40HQ', 'zh')
    expect(zhBrief).toContain('船东免箱期 RFP 谈判')
    expect(zhBrief).toContain(sim.evidenceStamp.shortCode)
    const enBrief = buildNegotiationBriefText(sim, 'USLAX 40HQ', 'en')
    expect(enBrief).toContain('CARRIER FREE-TIME RFP NEGOTIATION')
  })

  it('compares two competing carrier offers with ocean freight spread to locate exact cross-over dwell day & renders UI cleanly', () => {
    const offerA = getDefaultDDInput(DEFAULT_RULES_PACK) // USLAX 4+4 Separate
    const offerB = {
      ...offerA,
      demurrageSchedule: {
        ...offerA.demurrageSchedule!,
        freeDays: offerA.demurrageSchedule!.freeDays + 5, // +5 extra Demurrage free days
      },
    }

    // Offer B asks +$300/cntr higher ocean freight in exchange for +5 extra Demurrage free days
    const pk = compareTwoCarrierOffers({
      offerAInput: offerA,
      offerBInput: offerB,
      freightSpreadBMinusAPerCntrMajor: 300,
      demurrageSplitPct: 60,
    })

    // At short dwell (5d), Offer A wins because neither pays much D&D and Offer B costs +$300 ocean
    expect(pk.rows[0]!.winner).toBe('A')
    // At high dwell (18d), Offer B wins decisively by saving >$1,000+ in USLAX demurrage!
    expect(pk.rows[pk.rows.length - 1]!.winner).toBe('B')
    expect(pk.crossOverDwellDay).not.toBeNull()
    expect(pk.crossOverDwellDay!).toBeGreaterThan(5)

    // Bilingual SSR rendering of DDNegotiationSimulatorPanel
    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <DDNegotiationSimulatorPanel
          locale={locale}
          baseInput={offerA}
          activeTemplateName="USLAX 40HQ"
          rulesPack={DEFAULT_RULES_PACK}
        />,
      )
      expect(html).toContain('SHA-256:')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
