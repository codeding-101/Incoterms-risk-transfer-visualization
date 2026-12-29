import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DEFAULT_RULES_PACK } from '@/rules'
import { validateRulePackJson } from '@/rules/rulePackValidator'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  learnChargeAlias,
  listLearnedAliases,
  removeLearnedAlias,
} from '@/domain/normalizer/aliasLearner'
import { compareForwarderQuotes, type ForwarderQuoteOffer } from '@/domain/quote/quoteComparator'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { buildSampleDualCurrencyXlsxBlob } from '@/importers/sampleFiles'
import { decodeRuleShareHash, encodeRuleShareHash } from '@/storage/shareLink'
import { restoreWorkspaceBackup } from '@/storage/workspaceBackup'
import { BillEditorTable } from '@/ui/components/BillEditorTable'
import { RuleEngineConfigPanel } from '@/ui/components/RuleEngineConfigPanel'
import { QuoteCompareView } from '@/ui/components/quote/QuoteCompareView'

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'COSU639990042',
  forwarderName: 'Apex Logistics',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 2,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 39 (v4.2.0): Deterministic Alias Learning, RuleConfig Portability & 5-Mode Quote Comparator', () => {
  it('learns custom forwarder aliases deterministically, unlocks live R2 detection, and protects built-in aliases', () => {
    const baseTax = DEFAULT_RULES_PACK.taxonomy

    // Guard invalid inputs
    expect(learnChargeAlias(baseTax, 'origin_thc', 'A').added).toBe(false)
    expect(learnChargeAlias(baseTax, 'nonexistent_id', 'Custom Fee').added).toBe(false)

    // Learn quirky forwarder alias for Origin THC
    const learned = learnChargeAlias(baseTax, 'origin_thc', '港建特别操作附加费')
    expect(learned.added).toBe(true)
    expect(learned.normalizedAlias).toBe('港建特别操作附加费')

    // Deduplicate case-insensitively on repeat learn
    expect(learnChargeAlias(learned.taxonomy, 'origin_thc', '  港建特别操作附加费  ').added).toBe(false)

    // Schema validator accepts the mutated taxonomy pack cleanly
    const validation = validateRulePackJson('taxonomy', learned.taxonomy, DEFAULT_RULES_PACK)
    expect(validation.valid).toBe(true)

    // List learned aliases cleanly
    const diffList = listLearnedAliases(learned.taxonomy, baseTax)
    expect(diffList).toHaveLength(1)
    expect(diffList[0]!.canonicalId).toBe('origin_thc')
    expect(diffList[0]!.alias).toBe('港建特别操作附加费')

    // Live audit BEFORE learning: no R2 duplicate between THC & 港建特别操作附加费
    const billItems: BillLineItem[] = [
      { id: '1', rawName: 'THC', currency: 'CNY', unit: 'per_container', quantity: 2, unitPrice: 1150, billedAmount: 2300 },
      { id: '2', rawName: '港建特别操作附加费', currency: 'CNY', unit: 'per_container', quantity: 2, unitPrice: 1150, billedAmount: 2300 },
    ]
    const before = runFreightAudit({ shipment: BASE_SHIPMENT, billItems })
    expect(before.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(false)

    // Live audit AFTER learning: R2 duplicate IMMEDIATELY fires!
    const after = runFreightAudit(
      { shipment: BASE_SHIPMENT, billItems },
      { rulesPack: { ...DEFAULT_RULES_PACK, taxonomy: learned.taxonomy } },
    )
    expect(after.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(true)

    // Built-in alias cannot be deleted; custom alias can be deleted cleanly
    expect(removeLearnedAlias(learned.taxonomy, baseTax, 'origin_thc', 'THC').removed).toBe(false)
    const removed = removeLearnedAlias(learned.taxonomy, baseTax, 'origin_thc', '港建特别操作附加费')
    expect(removed.removed).toBe(true)
    expect(listLearnedAliases(removed.taxonomy, baseTax)).toHaveLength(0)
  })

  it('round-trips AuditRuleConfig across #fl-rules= share links, workspace backups, and headless CLI --rule-config', async () => {
    // 1) Zero-server #fl-rules= share link round-trip with auditRuleConfig only
    const hash = await encodeRuleShareHash(
      {},
      'Finance Team Q4 Config',
      undefined,
      undefined,
      {
        disabledRuleIds: ['R5_FX_MARKUP', 'BOGUS_RULE_ID'],
        thresholds: { fxMarkupThresholdBps: 200, arithmeticToleranceMinor: 999 },
      },
    )
    const decoded = await decodeRuleShareHash(hash, DEFAULT_RULES_PACK)
    expect(decoded?.valid).toBe(true)
    expect(decoded?.validRuleConfig?.disabledRuleIds).toEqual(['R5_FX_MARKUP']) // bogus ID stripped
    expect(decoded?.validRuleConfig?.thresholds.fxMarkupThresholdBps).toBe(200)
    expect(decoded?.validRuleConfig?.thresholds.arithmeticToleranceMinor).toBe(100) // safely clamped

    // 2) Workspace backup restore preserves & sanitizes auditRuleConfig
    const backupJson = JSON.stringify({
      schema: 'freightlint-workspace-backup',
      version: 1,
      exportedAt: '2026-12-29T00:00:00Z',
      ledgerRecords: [],
      mappingPresets: [],
      customRuleOverrides: {},
      auditRuleConfig: {
        disabledRuleIds: ['R10_JUNK_AND_ANOMALY_FEE'],
        thresholds: { longPerDayThresholdDays: 10 },
      },
    })
    const restored = await restoreWorkspaceBackup(backupJson)
    expect(restored.auditRuleConfig.disabledRuleIds).toEqual(['R10_JUNK_AND_ANOMALY_FEE'])
    expect(restored.auditRuleConfig.thresholds.longPerDayThresholdDays).toBe(10)

    // 3) Headless CLI --rule-config disables R5 on dual-currency sample invoice
    const tempDir = await mkdtemp(join(tmpdir(), 'freightlint-phase39-'))
    try {
      const sampleXlsx = join(tempDir, 'bill.xlsx')
      const cfgFile = join(tempDir, 'rule-config.json')
      await writeFile(
        sampleXlsx,
        Buffer.from(await (await buildSampleDualCurrencyXlsxBlob()).arrayBuffer()),
      )
      await writeFile(
        cfgFile,
        JSON.stringify({
          disabledRuleIds: ['R5_FX_MARKUP'],
          thresholds: { fxMarkupThresholdBps: 500 },
        }),
        'utf8',
      )

      const baseCli = await runCli([
        'audit',
        sampleXlsx,
        '--port',
        'CNNGB',
        '--fx',
        'USD=7.15',
        '--format',
        'json',
      ])
      const baseReport = JSON.parse(baseCli.stdout).report
      expect(baseReport.findings.some((f: { ruleId: string }) => f.ruleId === 'R5_FX_MARKUP')).toBe(
        true,
      )

      const cfgCli = await runCli([
        'audit',
        sampleXlsx,
        '--port',
        'CNNGB',
        '--fx',
        'USD=7.15',
        '--rule-config',
        cfgFile,
        '--format',
        'json',
      ])
      expect(cfgCli.exitCode).toBe(0)
      const cfgReport = JSON.parse(cfgCli.stdout).report
      expect(cfgReport.findings.some((f: { ruleId: string }) => f.ruleId === 'R5_FX_MARKUP')).toBe(
        false,
      )
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  it('compares EXPRESS (1:200) and RAIL (SMGS) quotes accurately and renders Phase 39 UI cleanly in zh & en', () => {
    // 1) EXPRESS mode: uses 1:200 volumetric factor & catches omitted FSC
    const expShipment: ShipmentContext = {
      ...BASE_SHIPMENT,
      transportMode: 'EXPRESS',
      containerSize: undefined,
      volumeCbm: 1, // 1 CBM * 200 = 200 KG chargeable > 80 KG gross
      actualGrossWeightKg: 80,
    }
    const expOffers: ForwarderQuoteOffer[] = [
      {
        id: 'dhl-a',
        forwarderName: 'Agent A (All-Included)',
        items: [
          { id: '1', rawName: 'Express Freight', currency: 'CNY', unit: 'per_kg', unitPrice: 38 },
          { id: '2', rawName: 'Fuel Surcharge FSC', currency: 'CNY', unit: 'per_bl', unitPrice: 1500, quantity: 1 },
          { id: '3', rawName: 'Export Customs', currency: 'CNY', unit: 'per_bl', unitPrice: 300, quantity: 1 },
        ],
      },
      {
        id: 'dhl-b',
        forwarderName: 'Agent B (Low-Ball Omitting FSC)',
        items: [
          { id: '1', rawName: 'Courier Freight', currency: 'CNY', unit: 'per_kg', unitPrice: 36 },
          { id: '2', rawName: 'Export Customs', currency: 'CNY', unit: 'per_bl', unitPrice: 300, quantity: 1 },
        ],
      },
    ]
    const expRes = compareForwarderQuotes({ shipment: expShipment, offers: expOffers })
    const agentB = expRes.offers.find((o) => o.offerId === 'dhl-b')!
    // 200 KG * 36 = 7200 + 300 = 7500 quoted, plus omitted FSC peer median 1500 = 9000 true landed!
    expect(agentB.quotedTotalMinor).toBe(750000)
    expect(agentB.omittedCharges.some((c) => c.canonicalId === 'air_fsc')).toBe(true)
    expect(agentB.estimatedOmissionsMinor).toBe(150000)

    // 2) RAIL mode: aligns DOC with SMGS waybill & detects omitted SMGS
    const railShipment: ShipmentContext = {
      ...BASE_SHIPMENT,
      transportMode: 'RAIL',
      containerSize: '40HQ',
      containerCount: 1,
    }
    const railOffers: ForwarderQuoteOffer[] = [
      {
        id: 'cr-1',
        forwarderName: 'CR Express Direct',
        items: [
          { id: '1', rawName: 'Rail Freight', currency: 'USD', unit: 'per_container', unitPrice: 4600, quantity: 1 },
          { id: '2', rawName: 'SMGS Waybill', currency: 'CNY', unit: 'per_bl', unitPrice: 600, quantity: 1 },
          { id: '3', rawName: 'Export Customs', currency: 'CNY', unit: 'per_bl', unitPrice: 400, quantity: 1 },
        ],
      },
      {
        id: 'cr-2',
        forwarderName: 'Rail Broker B (Omits SMGS)',
        items: [
          { id: '1', rawName: 'Rail Freight', currency: 'USD', unit: 'per_container', unitPrice: 4550, quantity: 1 },
          { id: '2', rawName: 'Export Customs', currency: 'CNY', unit: 'per_bl', unitPrice: 400, quantity: 1 },
        ],
      },
    ]
    const railRes = compareForwarderQuotes({ shipment: railShipment, offers: railOffers })
    const brokerB = railRes.offers.find((o) => o.offerId === 'cr-2')!
    expect(brokerB.omittedCharges.some((c) => c.canonicalId === 'rail_smgs_waybill')).toBe(true)
    expect(brokerB.estimatedOmissionsMinor).toBe(60000)

    // 3) Bilingual UI SSR checks
    const demo2 = DEMO_SCENARIOS[1]!
    const itemsWithUnknown: BillLineItem[] = [
      ...demo2.billItems,
      {
        id: 'unk-1',
        rawName: '港建特别操作附加费',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 280,
        billedAmount: 280,
      },
    ]
    const rep = runFreightAudit({ shipment: demo2.shipment, billItems: itemsWithUnknown })
    const NOOP = () => {}

    for (const locale of ['zh', 'en'] as const) {
      const billHtml = renderToStaticMarkup(
        <BillEditorTable
          locale={locale}
          activeTab="bill"
          onTabChange={NOOP}
          shipment={demo2.shipment}
          billItems={itemsWithUnknown}
          quoteItems={demo2.quoteItems}
          report={rep}
          selectedLineId={null}
          onSelectLine={NOOP}
          onChangeBillItems={NOOP}
          onChangeQuoteItems={NOOP}
          onOpenPasteModal={NOOP}
          onOpenFileModal={NOOP}
          onLearnChargeAlias={NOOP}
        />,
      )
      expect(billHtml).toContain(locale === 'zh' ? '归类学习' : 'Map Alias')

      const ruleHtml = renderToStaticMarkup(
        <RuleEngineConfigPanel
          locale={locale}
          ruleConfig={{ disabledRuleIds: [], thresholds: {} }}
          learnedAliases={[
            {
              canonicalId: 'origin_thc',
              nameZh: '起运港码头操作费',
              nameEn: 'Origin THC',
              alias: '港建特别操作附加费',
            },
          ]}
          onRemoveLearnedAlias={NOOP}
          onToggleRule={NOOP}
          onUpdateThreshold={NOOP}
          onResetConfig={NOOP}
        />,
      )
      expect(ruleHtml).toContain('港建特别操作附加费')
      expect(ruleHtml).toContain(locale === 'zh' ? '已学习的自定义费用别名' : 'Learned Custom Charge Aliases')

      const quoteHtml = renderToStaticMarkup(
        <QuoteCompareView
          locale={locale}
          shipment={QUOTE_COMPARE_DEMO.shipment}
          offers={QUOTE_COMPARE_DEMO.offers}
          rulesPack={DEFAULT_RULES_PACK}
          onChangeShipment={NOOP}
          onChangeOffers={NOOP}
          onLoadDemo={NOOP}
          onLockWinnerAsBaseline={NOOP}
        />,
      )
      expect(quoteHtml).toContain('EXPRESS')
      expect(quoteHtml).toContain('RAIL')
      expect(quoteHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
