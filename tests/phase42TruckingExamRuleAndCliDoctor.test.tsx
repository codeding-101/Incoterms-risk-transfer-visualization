import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CLI_VERSION, runCli } from '@/cli/runner'
import { DEFAULT_AUDIT_RULES, runFreightAudit } from '@/domain/audit/auditPipeline'
import { DEFAULT_AUDIT_RULE_CONFIG, RULE_CATALOG } from '@/domain/audit/ruleConfig'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { FindingsInspector } from '@/ui/components/FindingsInspector'
import { RuleEngineConfigPanel } from '@/ui/components/RuleEngineConfigPanel'

const BASE_FCL_EU: ShipmentContext = {
  shipmentRef: 'SH-R20-001',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 1,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'EUROPE',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 42 (v4.5.0): Rule R20 Trucking/Exam/PierPass Firewall & CLI doctor', () => {
  it('catches non-US_WEST PierPass, non-FCL drop-off/chassis, elevated FCL drop-off, high exam receipts & trucking waiting time', () => {
    expect(DEFAULT_AUDIT_RULES).toHaveLength(20)
    expect(RULE_CATALOG).toHaveLength(20)

    // 20a + 20c + 20d on FCL EUROPE bill (CNY settlement)
    const euItems: BillLineItem[] = [
      {
        id: 'r20-pier',
        rawName: 'PierPass TMF Fee',
        currency: 'USD',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 75,
        billedAmount: 75,
        billedFxRate: 7.15,
      },
      {
        id: 'r20-exam',
        rawName: 'Customs Exam Fee 海关查验费',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 5000,
        billedAmount: 5000,
      },
      {
        id: 'r20-wait',
        rawName: '拖车压车费 Waiting Time',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 600,
        billedAmount: 600,
      },
      {
        id: 'r20-zero',
        rawName: 'Complimentary Drop Off',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 0,
        billedAmount: 0,
      },
      {
        id: 'r20-unknown',
        rawName: 'Custom Misc XYZ 123',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 100,
        billedAmount: 100,
      },
    ]

    const euReport = runFreightAudit({ shipment: BASE_FCL_EU, billItems: euItems })
    const pierFinding = euReport.findings.find((f) => f.id === 'R20_PIERPASS_NON_USWC_r20-pier')
    expect(pierFinding).toBeDefined()
    expect(pierFinding?.severity).toBe('error')
    expect(pierFinding?.isAdvisory).toBeUndefined()
    expect(pierFinding?.disputedAmountMinor).toBe(53625) // 75 * 7.15 = 536.25 CNY

    const examFinding = euReport.findings.find((f) => f.id === 'R20_EXAM_RECEIPT_r20-exam')
    expect(examFinding).toBeDefined()
    expect(examFinding?.severity).toBe('warning')
    expect(examFinding?.isAdvisory).toBe(true)
    expect(examFinding?.disputedAmountMinor).toBeGreaterThan(0)

    const waitFinding = euReport.findings.find((f) => f.id === 'R20_TRUCK_WAIT_r20-wait')
    expect(waitFinding).toBeDefined()
    expect(waitFinding?.severity).toBe('warning')
    expect(waitFinding?.isAdvisory).toBe(true)
    expect(waitFinding?.disputedAmountMinor).toBe(60000)

    // US_WEST PierPass MUST NOT trigger 20a error
    const uswcReport = runFreightAudit({
      shipment: { ...BASE_FCL_EU, destinationRegion: 'US_WEST' },
      billItems: [euItems[0]!],
    })
    expect(
      uswcReport.findings.some((f) => f.id.startsWith('R20_PIERPASS_NON_USWC_')),
    ).toBe(false)

    // Relaxed exam threshold ($1000) suppresses CNY 5,000 (~$699) exam receipt warning
    const relaxedExam = runFreightAudit({
      shipment: BASE_FCL_EU,
      billItems: [euItems[1]!],
      ruleConfig: { disabledRuleIds: [], thresholds: { maxPassThroughExamUsd: 1000 } },
    })
    expect(relaxedExam.findings.some((f) => f.id.startsWith('R20_EXAM_RECEIPT_'))).toBe(false)

    // Disabling R20 suppresses all R20 findings cleanly
    const disabledR20 = runFreightAudit({
      shipment: BASE_FCL_EU,
      billItems: euItems,
      ruleConfig: {
        disabledRuleIds: ['R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT'],
        thresholds: {},
      },
    })
    expect(
      disabledR20.findings.some((f) => f.ruleId === 'R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT'),
    ).toBe(false)
  })

  it('blocks Drop-Off & Chassis on LCL bills and respects configurable FCL Drop-Off USD cap', () => {
    // 20b non-FCL blocker + 20c LCL fumigation receipt check
    const lclReport = runFreightAudit({
      shipment: {
        ...BASE_FCL_EU,
        transportMode: 'LCL',
        containerCount: 0,
        volumeCbm: 4,
      },
      billItems: [
        {
          id: 'lcl-drop',
          rawName: 'Container Drop-Off Fee 落箱费',
          currency: 'CNY',
          unit: 'per_container',
          quantity: 1,
          unitPrice: 800,
          billedAmount: 800,
        },
        {
          id: 'lcl-chassis',
          rawName: 'Chassis Rental Fee',
          currency: 'USD',
          unit: 'per_container',
          quantity: 1,
          unitPrice: 120,
          billedAmount: 120,
          billedFxRate: 7.15,
        },
        {
          id: 'lcl-fumi',
          rawName: 'Fumigation Fee 熏蒸费',
          currency: 'CNY',
          unit: 'per_bl',
          quantity: 1,
          unitPrice: 4000,
          billedAmount: 4000,
        },
      ],
    })
    expect(lclReport.findings.find((f) => f.id === 'R20_NON_FCL_EQUIP_lcl-drop')?.severity).toBe(
      'error',
    )
    expect(
      lclReport.findings.find((f) => f.id === 'R20_NON_FCL_EQUIP_lcl-chassis')?.severity,
    ).toBe('error')
    expect(lclReport.findings.find((f) => f.id === 'R20_EXAM_RECEIPT_lcl-fumi')?.isAdvisory).toBe(
      true,
    )

    // 20b elevated FCL drop-off in USD settlement currency
    const fclUsdShipment: ShipmentContext = {
      ...BASE_FCL_EU,
      settlementCurrency: 'USD',
      benchmarkFxRates: {},
    }
    const dropOffItem: BillLineItem = {
      id: 'fcl-drop',
      rawName: 'Container Drop-Off Fee',
      currency: 'USD',
      unit: 'per_container',
      quantity: 1,
      unitPrice: 220,
      billedAmount: 220,
    }
    const elevated = runFreightAudit({ shipment: fclUsdShipment, billItems: [dropOffItem] })
    const dropFinding = elevated.findings.find((f) => f.id === 'R20_DROPOFF_HIGH_fcl-drop')
    expect(dropFinding).toBeDefined()
    expect(dropFinding?.severity).toBe('warning')
    expect(dropFinding?.isAdvisory).toBe(true)
    expect(dropFinding?.disputedAmountMinor).toBe(10000) // $220 - $120 = $100.00

    // Custom threshold $250/cntr suppresses $220 drop-off alert
    const relaxedDrop = runFreightAudit({
      shipment: fclUsdShipment,
      billItems: [dropOffItem],
      ruleConfig: { disabledRuleIds: [], thresholds: { maxDropOffUsdPerCntr: 250 } },
    })
    expect(relaxedDrop.findings.some((f) => f.id.startsWith('R20_DROPOFF_HIGH_'))).toBe(false)
  })

  it('passes all 5 offline diagnostics in CLI `freightlint doctor` (table & JSON) and renders R20 UI cleanly', async () => {
    const tableRes = await runCli(['doctor'])
    expect(tableRes.exitCode).toBe(0)
    expect(tableRes.stderr).toBe('')
    expect(tableRes.stdout).toContain('[HEALTHY]')
    expect(tableRes.stdout).toContain('runtime_webcrypto')
    expect(tableRes.stdout).toContain('rule_packs_schema')
    expect(tableRes.stdout).toContain('rule_engine_20')
    expect(tableRes.stdout).toContain('money_and_utc_calendar')
    expect(tableRes.stdout).toContain('fips180_4_sha256')

    const jsonRes = await runCli(['doctor', '--format', 'json'])
    expect(jsonRes.exitCode).toBe(0)
    const parsed = JSON.parse(jsonRes.stdout) as {
      mode: string
      version: string
      healthy: boolean
      ruleCount: number
      canonicalChargeCount: number
      checks: Array<{ id: string; passed: boolean; detail: string }>
    }
    expect(parsed.mode).toBe('doctor')
    expect(parsed.version).toBe(CLI_VERSION)
    expect(parsed.healthy).toBe(true)
    expect(parsed.ruleCount).toBe(20)
    expect(parsed.canonicalChargeCount).toBeGreaterThanOrEqual(69)
    expect(parsed.checks).toHaveLength(5)
    expect(parsed.checks.every((c) => c.passed)).toBe(true)

    const helpRes = await runCli(['--help'])
    expect(helpRes.stdout).toContain('freightlint doctor')
    expect(helpRes.stdout).toContain('R1–R20')

    // Ensure zero raw markdown backticks inside RULE_CATALOG prose rendered as JSX
    for (const rule of RULE_CATALOG) {
      expect(rule.logicZh).not.toContain('`')
      expect(rule.logicEn).not.toContain('`')
    }

    // Bilingual SSR check for FindingsInspector & RuleEngineConfigPanel with R20 finding
    const probeItems: BillLineItem[] = [
      {
        id: 'ui-pier',
        rawName: 'PierPass TMF Fee',
        currency: 'USD',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 75,
        billedAmount: 75,
        billedFxRate: 7.15,
      },
    ]
    const probeReport = runFreightAudit({ shipment: BASE_FCL_EU, billItems: probeItems })
    const NOOP = () => {}

    for (const locale of ['zh', 'en'] as const) {
      const inspHtml = renderToStaticMarkup(
        <FindingsInspector
          locale={locale}
          report={probeReport}
          shipment={BASE_FCL_EU}
          billItems={probeItems}
          selectedLineId={null}
          onLocateLine={NOOP}
        />,
      )
      expect(inspHtml).toContain('R1–R20')
      expect(inspHtml).toContain(locale === 'zh' ? 'R20·拖查验' : 'R20·Truck/Exam')
      expect(inspHtml).toContain(locale === 'zh' ? '拖车/查验合规' : 'Trucking &amp; Exam')

      const cfgHtml = renderToStaticMarkup(
        <RuleEngineConfigPanel
          locale={locale}
          ruleConfig={DEFAULT_AUDIT_RULE_CONFIG}
          onToggleRule={NOOP}
          onUpdateThreshold={NOOP}
          onResetConfig={NOOP}
        />,
      )
      expect(cfgHtml).toContain('R20')
      expect(cfgHtml).toContain(locale === 'zh' ? '单柜落箱费参考上限' : 'Drop-Off Cap / Cntr')
      expect(cfgHtml).toContain(
        locale === 'zh' ? '查验/熏蒸实付凭据核验线' : 'Exam Receipt Gate',
      )
    }
  })
})
