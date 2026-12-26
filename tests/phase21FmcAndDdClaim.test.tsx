import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import {
  buildDefaultFmcInput,
  buildOverdueSampleFmcInput,
  DEFAULT_FMC_ELEMENTS,
  deriveLastChargeDateFromDD,
  evaluateFmcCompliance,
} from '@/domain/dd/fmcCompliance'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { DD_BATCH_DEMO_ROWS } from '@/demos/ddBatchDemo'
import { buildDDClaimLetterText } from '@/exporters/ddClaimExport'
import { DDFmcCompliancePanel } from '@/ui/components/dd/DDFmcCompliancePanel'
import { DDClaimPrintModal } from '@/ui/components/dd/DDClaimPrintModal'

const NOOP = () => {}
const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑/

describe('Phase 21: US FMC 46 CFR Part 541 Statutory Audit, A4 D&D Waiver Letter & Single-Bill Sync', () => {
  it('evaluates 46 CFR Part 541 30-day clock boundaries (VOCC & NVOCC), proper party, § 541.6 elements, § 541.8 & § 545.5', () => {
    const ddInput = getDefaultDDInput()
    const ddResult = calculateDD({
      ...ddInput,
      disputedDays: [],
      availableDate: undefined,
    })

    // 1. Exact day-30 boundary for VOCC is still compliant (no § 541.7 violation)
    const compliantInput = {
      ...buildDefaultFmcInput(ddInput, ddResult),
      enabled: true,
      lastChargeIncurredDate: '2026-05-15',
      invoiceIssueDate: '2026-06-14', // exactly 30 calendar days
      disputeWindowDays: 30,
      elements: { ...DEFAULT_FMC_ELEMENTS },
    }
    const compliant = evaluateFmcCompliance(compliantInput, { ddResult })
    expect(compliant.daysToInvoice).toBe(30)
    expect(compliant.daysOverdue).toBe(0)
    expect(compliant.paymentObligationEliminated).toBe(false)
    expect(compliant.verdictStatus).toBe('compliant')
    expect(compliant.statutoryWaiverPotentialMinor).toBe(0)

    // 2. Day-31 VOCC invoice eliminates payment obligation under § 541.7(a) & § 541.5
    const lateVocc = evaluateFmcCompliance(
      {
        ...compliantInput,
        invoiceIssueDate: '2026-06-15', // 31 calendar days -> 1 day overdue
      },
      { ddResult, billedTotalMinor: 250000, currency: 'USD' },
    )
    expect(lateVocc.daysToInvoice).toBe(31)
    expect(lateVocc.daysOverdue).toBe(1)
    expect(lateVocc.paymentObligationEliminated).toBe(true)
    expect(lateVocc.verdictStatus).toBe('obligation_eliminated')
    expect(lateVocc.statutoryWaiverPotentialMinor).toBe(250000)
    expect(lateVocc.findings.some((f) => f.citation.includes('541.7(a)'))).toBe(true)

    // 3. NVOCC pass-through clock starts from voccInvoiceReceivedDate (§ 541.7(b))
    const lateNvocc = evaluateFmcCompliance(
      {
        ...compliantInput,
        billingPartyType: 'nvocc',
        voccInvoiceReceivedDate: '2026-05-20',
        invoiceIssueDate: '2026-06-25', // 36 days after NVOCC received VOCC invoice
      },
      { billedTotalMinor: 180000, currency: 'USD' },
    )
    expect(lateNvocc.statutoryClockStartDate).toBe('2026-05-20')
    expect(lateNvocc.daysOverdue).toBe(6)
    expect(lateNvocc.paymentObligationEliminated).toBe(true)
    expect(lateNvocc.findings.some((f) => f.citation.includes('541.7(b)'))).toBe(true)

    // 4. Improper billed party (trucker_broker & notify_party) violates § 541.4
    const truckerHit = evaluateFmcCompliance({
      ...compliantInput,
      billedPartyRole: 'trucker_broker',
    })
    expect(truckerHit.paymentObligationEliminated).toBe(true)
    expect(truckerHit.findings.some((f) => f.id === 'FMC_541_4_IMPROPER_PARTY')).toBe(true)

    const notifyHit = evaluateFmcCompliance({
      ...compliantInput,
      billedPartyRole: 'notify_party',
    })
    expect(notifyHit.paymentObligationEliminated).toBe(true)

    // 5. Missing mandatory § 541.6 elements + short § 541.8 dispute window + § 545.5 incentive defense
    const ddWithDisputes = calculateDD(ddInput) // default input includes unavailable/disputed days
    const overdueSample = buildOverdueSampleFmcInput(ddInput, ddWithDisputes)
    const sampleReport = evaluateFmcCompliance(overdueSample, { ddResult: ddWithDisputes })
    expect(sampleReport.paymentObligationEliminated).toBe(true)
    expect(sampleReport.daysOverdue).toBe(8)
    expect(sampleReport.missingElements.some((m) => m.key === 'hasComplianceCertification')).toBe(true)
    expect(sampleReport.findings.some((f) => f.id === 'FMC_541_8_DISPUTE_WINDOW')).toBe(true)
    expect(sampleReport.findings.some((f) => f.id === 'FMC_545_5_INCENTIVE_PRINCIPLE')).toBe(true)

    // 6. Pure mitigation_grounds status when timely & complete but has § 545.5 or § 541.8 grounds
    const mitigationOnly = evaluateFmcCompliance(
      {
        ...compliantInput,
        disputeWindowDays: 14,
      },
      { ddResult: ddWithDisputes },
    )
    expect(mitigationOnly.paymentObligationEliminated).toBe(false)
    expect(mitigationOnly.verdictStatus).toBe('mitigation_grounds')
  })

  it('derives demurrage-only last charge date accurately and exports bilingual D&D claim email text', () => {
    const base = getDefaultDDInput()
    // Demurrage-only (gateOutFullDate === emptyReturnDate -> 0 detention chargeable days)
    const demOnlyInput = {
      ...base,
      mode: 'separate' as const,
      dischargeDate: '2026-05-01',
      availableDate: '2026-05-01',
      gateOutFullDate: '2026-05-12',
      emptyReturnDate: '2026-05-13',
      demurrageSchedule: { freeDays: 4, tiers: [{ fromDay: 1, toDay: null, dailyRate: 200 }] },
      detentionSchedule: { freeDays: 5, tiers: [{ fromDay: 1, toDay: null, dailyRate: 150 }] },
    }
    const demOnlyRes = calculateDD(demOnlyInput)
    expect(deriveLastChargeDateFromDD(demOnlyInput, demOnlyRes)).toBe('2026-05-12')
    expect(deriveLastChargeDateFromDD(base)).toBe(base.emptyReturnDate)

    const singleRes = calculateDD(base)
    const fmc = evaluateFmcCompliance(buildOverdueSampleFmcInput(base, singleRes), {
      ddResult: singleRes,
    })
    const batchSummary = calculateDDBatch(base, DD_BATCH_DEMO_ROWS)

    for (const lang of ['zh', 'en', 'bilingual'] as const) {
      const singleText = buildDDClaimLetterText({
        language: lang,
        mode: 'single',
        input: base,
        singleResult: singleRes,
        batchSummary: null,
        fmcReport: fmc,
        templateName: 'US LA/LB',
        referenceNo: 'MAEU928374610',
        carrierName: 'Maersk Line',
        companyName: 'Test Logistics Ltd',
        contactName: 'Ops Manager',
      })
      expect(singleText).toContain('MAEU928374610')
      expect(singleText).toContain('46 CFR')
      expect(singleText).not.toMatch(BANNED_SLANG_RE)

      const batchText = buildDDClaimLetterText({
        language: lang,
        mode: 'batch',
        input: base,
        singleResult: null,
        batchSummary,
        fmcReport: null,
        referenceNo: 'BATCH-2026-05',
      })
      expect(batchText).toContain(DD_BATCH_DEMO_ROWS[0]!.containerNo)
      expect(batchText).not.toMatch(BANNED_SLANG_RE)
    }

    // Verify synced D&D line + audited quote baseline triggers exact R4 overcharge on Demo 2
    const demo2 = DEMO_SCENARIOS[1]!
    const syncedReport = runFreightAudit({
      shipment: demo2.shipment,
      billItems: [
        ...demo2.billItems,
        {
          id: 'dd-sync-bill',
          rawName: 'Demurrage & Detention (D&D 滞港滞箱费)',
          currency: 'USD',
          unitPrice: 2000,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 2000,
        },
      ],
      quoteItems: [
        ...demo2.quoteItems,
        {
          id: 'dd-sync-quote',
          rawName: 'Demurrage & Detention (D&D 滞港滞箱费)',
          currency: 'USD',
          unitPrice: 1200,
          quantity: 1,
          unit: 'per_bl',
        },
      ],
    })
    const ddFinding = syncedReport.findings.find(
      (f) => f.lineItemId === 'dd-sync-bill' && f.ruleId === 'R4_QUOTE_VARIANCE',
    )
    expect(ddFinding).toBeDefined()
    // USD 800 overcharge * 7.15 CNY = CNY 5,720.00 (572000 minor)
    expect(ddFinding!.disputedAmountMinor).toBe(572000)
  })

  it('renders DDFmcCompliancePanel and DDClaimPrintModal cleanly in zh & en across single and batch modes', () => {
    const base = getDefaultDDInput()
    const singleRes = calculateDD(base)
    const batchSummary = calculateDDBatch(base, DD_BATCH_DEMO_ROWS)
    const sampleFmcInput = buildOverdueSampleFmcInput(base, singleRes)
    const sampleFmcReport = evaluateFmcCompliance(sampleFmcInput, { ddResult: singleRes })

    for (const locale of ['zh', 'en'] as const) {
      const panelHtml = renderToStaticMarkup(
        <DDFmcCompliancePanel
          locale={locale}
          currency={base.currency}
          input={sampleFmcInput}
          report={sampleFmcReport}
          onChange={NOOP}
          onLoadOverdueSample={NOOP}
        />,
      )
      expect(panelHtml).toContain('46 CFR')
      expect(panelHtml).toContain('541.5')
      expect(panelHtml).not.toMatch(BANNED_SLANG_RE)

      const singlePrintHtml = renderToStaticMarkup(
        <DDClaimPrintModal
          locale={locale}
          workMode="single"
          input={base}
          singleResult={singleRes}
          batchSummary={null}
          fmcReport={sampleFmcReport}
          activeTemplateName="US LA/LB"
          defaultReferenceNo="MAEU928374610"
          onClose={NOOP}
        />,
      )
      expect(singlePrintHtml).toContain('MAEU928374610')
      expect(singlePrintHtml).toContain('46 CFR')
      expect(singlePrintHtml).not.toMatch(BANNED_SLANG_RE)

      const batchPrintHtml = renderToStaticMarkup(
        <DDClaimPrintModal
          locale={locale}
          workMode="batch"
          input={base}
          singleResult={null}
          batchSummary={batchSummary}
          fmcReport={null}
          activeTemplateName="US LA/LB"
          defaultReferenceNo="BATCH-2026-05"
          onClose={NOOP}
        />,
      )
      expect(batchPrintHtml).toContain(DD_BATCH_DEMO_ROWS[0]!.containerNo)
      expect(batchPrintHtml).not.toMatch(BANNED_SLANG_RE)
    }
  })
})
