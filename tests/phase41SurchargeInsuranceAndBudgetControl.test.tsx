import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { evaluateFreightBudgetControl } from '@/domain/analytics/budgetControl'
import { computeLedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { createLedgerRecord } from '@/storage/auditLedger'
import { LedgerAnalyticsCharts } from '@/ui/components/ledger/LedgerAnalyticsCharts'

const OCEAN_SHIPMENT: ShipmentContext = {
  shipmentRef: 'MAEU998120044',
  forwarderName: 'Pacific Link Freight',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 1,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'EUROPE',
  settlementCurrency: 'USD',
  benchmarkFxRates: { USD: 1, EUR: 1.08, CNY: 0.14 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 41 (v4.4.0): Rule R19 Surcharge/Insurance Guard & Monthly Freight Budget Control', () => {
  it('blocks BAF+EBS double fuel-dip (19b), flags surcharge ratio distortion (19a), and catches marine insurance markup (19c)', () => {
    const billItems: BillLineItem[] = [
      { id: 'f1', rawName: 'Ocean Freight', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 1500, billedAmount: 1500 },
      { id: 's-baf', rawName: 'BAF Bunker Adjustment', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 250, billedAmount: 250 },
      { id: 's-ebs', rawName: 'EBS Emergency Bunker', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 180, billedAmount: 180 },
      { id: 's-pss', rawName: 'PSS Peak Season', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 350, billedAmount: 350 },
      { id: 's-cic', rawName: 'CIC Container Imbalance', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 150, billedAmount: 150 },
      { id: 's-ets', rawName: 'EU ETS Carbon Surcharge', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 90, billedAmount: 90 },
      { id: 'ins-hi', rawName: 'Marine Cargo Insurance', currency: 'USD', unit: 'percentage', quantity: 1, unitPrice: 0.9, billedAmount: 900 },
      { id: 'ins-ok', rawName: 'Cargo Insurance Standard', currency: 'USD', unit: 'percentage', quantity: 1, unitPrice: 0.3, billedAmount: 300 },
    ]

    const report = runFreightAudit({ shipment: OCEAN_SHIPMENT, billItems })

    // 19b: BAF + EBS double fuel-dip -> hard error disputing 100% of EBS ($180 = 18000 minor)
    const stackFinding = report.findings.find((f) => f.id === 'R19_BAF_EBS_STACK_s-ebs')
    expect(stackFinding).toBeDefined()
    expect(stackFinding?.ruleId).toBe('R19_SURCHARGE_AND_INSURANCE_AUDIT')
    expect(stackFinding?.category).toBe('surcharge_insurance')
    expect(stackFinding?.severity).toBe('error')
    expect(stackFinding?.disputedAmountMinor).toBe(18000)
    expect(stackFinding?.relatedLineItemIds).toEqual(['s-baf'])

    // 19a: Surcharges ($250+$180+$350+$150 = $930, excluding $90 EU ETS) / $1,500 = 62.0% > 45% ($675) -> excess $255 (25500 minor)
    const ratioFinding = report.findings.find((f) => f.id.startsWith('R19_SURCHARGE_RATIO_'))
    expect(ratioFinding).toBeDefined()
    expect(ratioFinding?.severity).toBe('warning')
    expect(ratioFinding?.isAdvisory).toBe(true)
    expect(ratioFinding?.disputedAmountMinor).toBe(25500)
    expect(ratioFinding?.evidence?.ratioPct).toBe(62)

    // 19c: Marine Insurance at 0.9% > 0.5% -> excess = (0.4/0.9)*900 = $400 (40000 minor); 0.3% does NOT fire
    const insFinding = report.findings.find((f) => f.id === 'R19_INS_RATE_ins-hi')
    expect(insFinding).toBeDefined()
    expect(insFinding?.disputedAmountMinor).toBe(40000)
    expect(report.findings.some((f) => f.id === 'R19_INS_RATE_ins-ok')).toBe(false)

    // Custom ruleConfig thresholds override R19 caps cleanly
    const relaxed = runFreightAudit({
      shipment: OCEAN_SHIPMENT,
      billItems,
      ruleConfig: {
        disabledRuleIds: [],
        thresholds: { maxOceanSurchargeRatioPct: 75, maxCargoInsuranceRatePct: 1.0 },
      },
    })
    expect(relaxed.findings.some((f) => f.id.startsWith('R19_SURCHARGE_RATIO_'))).toBe(false)
    expect(relaxed.findings.some((f) => f.id.startsWith('R19_INS_RATE_'))).toBe(false)
    // 19b still catches BAF+EBS stack unless R19 is disabled
    expect(relaxed.findings.some((f) => f.id === 'R19_BAF_EBS_STACK_s-ebs')).toBe(true)

    // All-In bill skips 19a & 19b cleanly (R2 owns All-In unbundling)
    const demo2 = DEMO_SCENARIOS[1]!
    const demo2Report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    expect(demo2Report.findings.some((f) => f.ruleId === 'R19_SURCHARGE_AND_INSURANCE_AUDIT')).toBe(false)
  })

  it('evaluates monthly freight budget redlines, saved_by_audit status, annualized projections & renders bilingual Ledger UI', () => {
    const res = evaluateFreightBudgetControl({
      currency: 'CNY',
      monthlyBudgetMajor: 180000,
      monthlySeries: [
        {
          month: '2026-09',
          currency: 'CNY',
          shipmentCount: 2,
          invoicedMinor: 11000000, // 61.1% -> within_budget
          disputedMinor: 1000000,
          auditedPayableMinor: 10000000,
          realizedRecoveredMinor: 1000000,
          savingsRatePct: 9.1,
        },
        {
          month: '2026-10',
          currency: 'CNY',
          shipmentCount: 3,
          invoicedMinor: 17000000, // 94.4% -> near_limit
          disputedMinor: 1200000,
          auditedPayableMinor: 15800000, // 87.8%
          realizedRecoveredMinor: 0,
          savingsRatePct: 7.1,
        },
        {
          month: '2026-11',
          currency: 'CNY',
          shipmentCount: 4,
          invoicedMinor: 23000000, // over_budget even after audit
          disputedMinor: 3000000,
          auditedPayableMinor: 20000000,
          realizedRecoveredMinor: 2000000,
          savingsRatePct: 13.0,
        },
        {
          month: '2026-12',
          currency: 'CNY',
          shipmentCount: 3,
          invoicedMinor: 20454525, // 113.6% OVER budget before audit!
          disputedMinor: 3645300,
          auditedPayableMinor: 16809225, // 93.4% BACK UNDER budget after audit!
          realizedRecoveredMinor: 3645300,
          savingsRatePct: 17.8,
        },
      ],
    })

    expect(res.monthsEvaluated).toBe(4)
    expect(res.months[0]!.status).toBe('within_budget')
    expect(res.months[1]!.status).toBe('near_limit')
    expect(res.months[2]!.status).toBe('over_budget')
    expect(res.months[3]!.status).toBe('saved_by_audit')
    expect(res.totalMonthsSavedByAudit).toBe(1)
    expect(res.latestMonth?.varianceBeforeAuditMinor).toBeLessThan(0)
    expect(res.latestMonth?.varianceAfterAuditMinor).toBeGreaterThan(0)
    expect(res.annualizedAuditSavingsMinor).toBe(
      res.annualizedInvoicedMinor - res.annualizedAuditedMinor,
    )
    expect(res.evidenceStamp.shortCode).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    )

    // Zero budget -> no_budget
    const noBudget = evaluateFreightBudgetControl({
      currency: 'CNY',
      monthlyBudgetMajor: 0,
      monthlySeries: res.months.map((m) => ({
        month: m.month,
        currency: 'CNY',
        shipmentCount: m.shipmentCount,
        invoicedMinor: m.invoicedMinor,
        disputedMinor: m.disputedMinor,
        auditedPayableMinor: m.auditedPayableMinor,
        realizedRecoveredMinor: 0,
        savingsRatePct: 0,
      })),
    })
    expect(noBudget.latestMonth?.status).toBe('no_budget')

    // Bilingual SSR rendering of LedgerAnalyticsCharts with 3 Demo 2 records -> triggers saved_by_audit on CNY 180,000 default budget!
    const demo2 = DEMO_SCENARIOS[1]!
    const r2 = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const rec = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report: r2,
    })
    const threeRecs = [rec, { ...rec, id: 'r2' }, { ...rec, id: 'r3' }]
    const visual = computeLedgerVisualAnalytics(threeRecs)

    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <LedgerAnalyticsCharts locale={locale} analytics={visual} />,
      )
      expect(html).toContain(locale === 'zh' ? '审计核减拉回预算内 ✓' : 'Brought Under Budget by Audit ✓')
      expect(html).toContain('R1–R20')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
