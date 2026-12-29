import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  clampSafeNumber,
  getPlausibleFxBand,
  validateAllInputs,
  validateBillLineGuardrails,
  validateShipmentGuardrails,
} from '@/domain/audit/inputGuardrails'
import {
  countCustomizedThresholds,
  DEFAULT_AUDIT_RULE_CONFIG,
  resolveRuleThresholds,
  RULE_CATALOG,
  type AuditRuleConfig,
} from '@/domain/audit/ruleConfig'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { BillEditorTable } from '@/ui/components/BillEditorTable'
import { FindingsInspector } from '@/ui/components/FindingsInspector'
import { RuleEngineConfigPanel } from '@/ui/components/RuleEngineConfigPanel'
import { ShipmentContextPanel } from '@/ui/components/ShipmentContextPanel'

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'COSU639990001',
  forwarderName: 'Pacific Link Freight',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 3,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 38 (v4.1.0): Real-Time Sync, Input Boundary Guardrails & R1–R18 Rule Config Engine', () => {
  it('validates FX corridors, unit×quantity conflicts, and extreme values deterministically', () => {
    // 1. FX corridor ranges
    expect(getPlausibleFxBand('USD', 'CNY')).toEqual({ min: 6.5, max: 8.5, typical: 7.15 })
    const cnyToUsd = getPlausibleFxBand('CNY', 'USD')
    expect(cnyToUsd?.min).toBeGreaterThan(0.1)
    expect(cnyToUsd?.max).toBeLessThan(0.2)
    expect(getPlausibleFxBand('EUR', 'USD')).not.toBeNull()
    expect(getPlausibleFxBand('CNY', 'CNY')).toEqual({ min: 0.99, max: 1.01, typical: 1 })

    // 2. Safe number clamping against NaN / Infinity / catastrophic magnitudes
    expect(clampSafeNumber(Number.NaN, { fallback: 1 })).toBe(1)
    expect(clampSafeNumber(Number.POSITIVE_INFINITY, { fallback: 0, max: 100 })).toBe(0)
    expect(clampSafeNumber(9999, { max: 100 })).toBe(100)
    expect(clampSafeNumber(-999, { min: 0 })).toBe(0)

    // 3. Shipment-level guardrails
    expect(validateShipmentGuardrails(BASE_SHIPMENT)).toHaveLength(0)
    const badShipmentIssues = validateShipmentGuardrails({
      ...BASE_SHIPMENT,
      benchmarkFxRates: { USD: 9.8, EUR: 0 },
      containerCount: 600,
      blCount: 550,
      fxMarkupThresholdBps: 2500,
    })
    expect(badShipmentIssues.some((i) => i.code === 'FX_OUT_OF_RANGE' && i.currency === 'USD')).toBe(true)
    expect(badShipmentIssues.some((i) => i.code === 'FX_INVALID' && i.currency === 'EUR')).toBe(true)
    expect(badShipmentIssues.filter((i) => i.code === 'EXTREME_VALUE').length).toBe(3)

    // 4. Line-level guardrails: FX out-of-range, per_bl with container qty, per_container on DOC, extreme values
    const lines: BillLineItem[] = [
      {
        id: 'l-fx-bad',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unit: 'per_container',
        quantity: 3,
        unitPrice: 2400,
        billedAmount: 7200,
        billedFxRate: 9.5, // outside 6.5–8.5!
      },
      {
        id: 'l-bl-conflict',
        rawName: 'Customs Clearance',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 3, // per_bl filled with containerCount 3!
        unitPrice: 300,
        billedAmount: 900,
      },
      {
        id: 'l-doc-cntr',
        rawName: 'DOC Fee',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 3, // DOC is defaultUnit per_bl
        unitPrice: 550,
        billedAmount: 1650,
      },
      {
        id: 'l-cntr-over',
        rawName: 'THC Origin',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 5, // exceeds containerCount 3
        unitPrice: 1150,
        billedAmount: 5750,
      },
      {
        id: 'l-neg-qty',
        rawName: 'Seal Fee',
        currency: 'CNY',
        unit: 'per_container',
        quantity: -2,
        unitPrice: 50,
        billedAmount: -100,
      },
      {
        id: 'l-extreme',
        rawName: 'Vague Surcharge',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 50_000_000,
        billedAmount: 50_000_000,
      },
      {
        id: 'l-zero',
        rawName: 'Complimentary Storage',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 0,
        billedAmount: 0,
      },
    ]

    const all = validateAllInputs(BASE_SHIPMENT, lines)
    expect(all.totalErrorCount).toBeGreaterThanOrEqual(2)
    expect(all.totalWarningCount).toBeGreaterThanOrEqual(4)

    const fxWarn = validateBillLineGuardrails(lines[0]!, BASE_SHIPMENT).find(
      (i) => i.code === 'FX_OUT_OF_RANGE',
    )
    expect(fxWarn?.quickFixPatch).toEqual({ billedFxRate: 7.15 })

    const blConflict = validateBillLineGuardrails(lines[1]!, BASE_SHIPMENT).find(
      (i) => i.code === 'UNIT_QTY_CONFLICT',
    )
    expect(blConflict?.quickFixPatch).toEqual({ quantity: 1 })

    const docConflict = validateBillLineGuardrails(lines[2]!, BASE_SHIPMENT).find(
      (i) => i.code === 'UNIT_QTY_CONFLICT',
    )
    expect(docConflict?.quickFixPatch).toEqual({ unit: 'per_bl', quantity: 1 })

    const cntrOver = validateBillLineGuardrails(lines[3]!, BASE_SHIPMENT).find(
      (i) => i.code === 'UNIT_QTY_CONFLICT',
    )
    expect(cntrOver?.quickFixPatch).toEqual({ quantity: 3 })

    expect(
      validateBillLineGuardrails(lines[4]!, BASE_SHIPMENT).some((i) => i.code === 'NEGATIVE_VALUE'),
    ).toBe(true)
    expect(
      validateBillLineGuardrails(lines[5]!, BASE_SHIPMENT).some((i) => i.code === 'EXTREME_VALUE'),
    ).toBe(true)
    expect(
      validateBillLineGuardrails(lines[6]!, BASE_SHIPMENT).some((i) => i.code === 'ZERO_VALUE'),
    ).toBe(true)
  })

  it('supports toggling any of R1–R18 ON/OFF and live configurable thresholds across Single-Bill & Monthly SOA', () => {
    // Full 20-rule catalog completeness
    expect(RULE_CATALOG).toHaveLength(20)
    for (const r of RULE_CATALOG) {
      expect(r.logicZh.length).toBeGreaterThan(15)
      expect(r.logicEn.length).toBeGreaterThan(15)
      expect(r.basisZh.length).toBeGreaterThan(4)
    }

    // Threshold clamping & counting
    const clamped = resolveRuleThresholds({
      disabledRuleIds: [],
      thresholds: {
        fxMarkupThresholdBps: 500,
        fxSevereMarkupBps: 200, // lower than warning -> auto-raised to 500
        arithmeticToleranceMinor: 9999, // clamped to max 100
      },
    })
    expect(clamped.fxMarkupThresholdBps).toBe(500)
    expect(clamped.fxSevereMarkupBps).toBe(500)
    expect(clamped.arithmeticToleranceMinor).toBe(100)
    expect(
      countCustomizedThresholds({
        disabledRuleIds: [],
        thresholds: { fxMarkupThresholdBps: 250, longPerDayThresholdDays: 7 },
      }),
    ).toBe(2)

    // Disabling R5 immediately removes all R5 FX findings & reduces disputed amount
    const demo2 = DEMO_SCENARIOS[1]!
    const baseline = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    expect(baseline.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(true)

    const withoutR5 = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      ruleConfig: { disabledRuleIds: ['R5_FX_MARKUP'], thresholds: {} },
    })
    expect(withoutR5.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(false)
    expect(withoutR5.totalHardDisputedMinor).toBeLessThan(baseline.totalHardDisputedMinor)

    // Custom R1 arithmeticToleranceMinor (50 minor = 0.50) suppresses 0.25 rounding diff while catching 2.00 diff
    const mathItems: BillLineItem[] = [
      {
        id: 'm1',
        rawName: 'THC',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 1000,
        billedAmount: 1000.25,
      },
    ]
    const strictMath = runFreightAudit({ shipment: BASE_SHIPMENT, billItems: mathItems })
    expect(strictMath.findings.some((f) => f.ruleId === 'R1_ARITHMETIC')).toBe(true)
    const relaxedMath = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: mathItems,
      ruleConfig: { disabledRuleIds: [], thresholds: { arithmeticToleranceMinor: 50 } },
    })
    expect(relaxedMath.findings.some((f) => f.ruleId === 'R1_ARITHMETIC')).toBe(false)

    // Custom R18 longPerDayThresholdDays = 7 catches a 10-day storage line (default 14 does not)
    const dayItems: BillLineItem[] = [
      {
        id: 'd1',
        rawName: 'Storage Fee',
        currency: 'CNY',
        unit: 'per_day',
        quantity: 10,
        unitPrice: 100,
        billedAmount: 1000,
      },
    ]
    expect(
      runFreightAudit({ shipment: BASE_SHIPMENT, billItems: dayItems }).findings.some(
        (f) => f.ruleId === 'R18_BILLING_COMPLIANCE_AUDIT',
      ),
    ).toBe(false)
    expect(
      runFreightAudit({
        shipment: BASE_SHIPMENT,
        billItems: dayItems,
        ruleConfig: { disabledRuleIds: [], thresholds: { longPerDayThresholdDays: 7 } },
      }).findings.some((f) => f.ruleId === 'R18_BILLING_COMPLIANCE_AUDIT'),
    ).toBe(true)

    // Monthly SOA respects disabledRuleIds cleanly
    const soaNoR2 = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      ruleConfig: { disabledRuleIds: ['R2_DUPLICATE'], thresholds: {} },
    })
    expect(
      soaNoR2.shipments.every((s) => !s.report.findings.some((f) => f.ruleId === 'R2_DUPLICATE')),
    ).toBe(true)
  })

  it('recomputes settlement totals immediately when stale billedSettlementAmount is cleared and renders Phase 38 UI cleanly in zh & en', () => {
    // Verify reactivity contract: clearing billedSettlementAmount on FX change updates totalBilledMinor & R5
    const importedRow: BillLineItem = {
      id: 'imp-1',
      rawName: 'Ocean Freight',
      currency: 'USD',
      unit: 'per_container',
      quantity: 2,
      unitPrice: 2000,
      billedAmount: 4000,
      billedFxRate: 7.45,
      billedSettlementAmount: 29800,
    }
    const before = runFreightAudit({ shipment: BASE_SHIPMENT, billItems: [importedRow] })
    expect(before.totalBilledMinor).toBe(2980000)
    expect(before.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(true)

    // After user edits FX to 7.15 (and BillEditorTable clears stale billedSettlementAmount)
    const editedRow: BillLineItem = {
      ...importedRow,
      billedFxRate: 7.15,
      billedSettlementAmount: undefined,
    }
    const after = runFreightAudit({ shipment: BASE_SHIPMENT, billItems: [editedRow] })
    expect(after.totalBilledMinor).toBe(2860000)
    expect(after.findings.some((f) => f.ruleId === 'R5_FX_MARKUP')).toBe(false)

    // Bilingual UI SSR: RuleEngineConfigPanel, BillEditorTable guardrails, ShipmentContextPanel FX warning, FindingsInspector disabled chip
    const demo2 = DEMO_SCENARIOS[1]!
    const cfg: AuditRuleConfig = {
      disabledRuleIds: ['R10_JUNK_AND_ANOMALY_FEE'],
      thresholds: { fxMarkupThresholdBps: 200 },
    }
    const rep = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      ruleConfig: cfg,
    })
    const NOOP = () => {}

    for (const locale of ['zh', 'en'] as const) {
      const panelHtml = renderToStaticMarkup(
        <RuleEngineConfigPanel
          locale={locale}
          ruleConfig={cfg}
          currentReport={rep}
          activePolicyCount={3}
          onToggleRule={NOOP}
          onUpdateThreshold={NOOP}
          onResetConfig={NOOP}
          onJumpToPolicies={NOOP}
        />,
      )
      expect(panelHtml).toContain('R1_ARITHMETIC')
      expect(panelHtml).toContain('R18_BILLING_COMPLIANCE_AUDIT')
      expect(panelHtml).toContain(locale === 'zh' ? '已停用' : 'Disabled')
      expect(panelHtml).toContain(locale === 'zh' ? '恢复默认' : 'Reset Defaults')
      expect(panelHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)

      const inspectorHtml = renderToStaticMarkup(
        <FindingsInspector
          locale={locale}
          report={rep}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          selectedLineId={null}
          onLocateLine={NOOP}
          disabledRuleIds={cfg.disabledRuleIds}
          customThresholdCount={1}
          onOpenRuleEngine={NOOP}
        />,
      )
      expect(inspectorHtml).toContain(locale === 'zh' ? '规则与阈值' : 'Tune Rules')
      expect(inspectorHtml).toContain(locale === 'zh' ? '关' : 'OFF')

      const warnShipHtml = renderToStaticMarkup(
        <ShipmentContextPanel
          locale={locale}
          shipment={{ ...BASE_SHIPMENT, benchmarkFxRates: { USD: 9.9, EUR: 7.75 } }}
          onChange={NOOP}
        />,
      )
      expect(warnShipHtml).toContain('6.5–8.5')

      const billHtml = renderToStaticMarkup(
        <BillEditorTable
          locale={locale}
          activeTab="bill"
          onTabChange={NOOP}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          quoteItems={demo2.quoteItems}
          report={rep}
          selectedLineId={null}
          onSelectLine={NOOP}
          onChangeBillItems={NOOP}
          onChangeQuoteItems={NOOP}
          onOpenPasteModal={NOOP}
          onOpenFileModal={NOOP}
        />,
      )
      expect(billHtml).toContain(locale === 'zh' ? '录入边界提示' : 'input check')
      expect(DEFAULT_AUDIT_RULE_CONFIG.disabledRuleIds).toEqual([])
    }
  })
})
