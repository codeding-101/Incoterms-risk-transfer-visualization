import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DD_BATCH_DEMO_ROWS } from '@/demos/ddBatchDemo'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { applyAllQuickFixes, applyQuickFix, getFixableFindings, getQuickFixSuggestion } from '@/domain/audit/quickFix'
import { learnChargeAlias, mergeTaxonomyWithDefaults } from '@/domain/normalizer/aliasLearner'
import { DEFAULT_RULES_PACK } from '@/rules'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { buildBatchDDHtmlReport, buildSingleDDHtmlReport } from '@/domain/dd/ddHtmlReportExporter'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { buildOverdueSampleFmcInput, evaluateFmcCompliance } from '@/domain/dd/fmcCompliance'
import { DDClaimPrintModal } from '@/ui/components/dd/DDClaimPrintModal'

describe('Phase 43 (v4.6.0): Expanded R12-R20 Quick-Fix, Demo 7 & Offline HTML5 D&D Dossier', () => {
  it('remediates R12, R15 (dry reefer & mixed qty), R17, R18, R19 (BAF+EBS) & R20 hard blockers via Quick-Fix', () => {
    // 1. Demo 7 (Shanghai -> Rotterdam 2x40HQ) fires R18 + R19 (19a/19b/19c) + R20 (20a/20b/20c/20d)
    // and MUST NOT falsely flag percentage-unit marine insurance as an R1 arithmetic mismatch
    const demo7 = DEMO_SCENARIOS.find((d) => d.id === 'demo-eu-surcharge-exam-r18-r20')!
    expect(demo7).toBeDefined()
    const d7Before = runFreightAudit({ shipment: demo7.shipment, billItems: demo7.billItems })
    expect(d7Before.findings.some((f) => f.ruleId === 'R1_ARITHMETIC')).toBe(false)
    expect(d7Before.findings.some((f) => f.id.startsWith('R18_LATE_INTEREST_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R19_BAF_EBS_STACK_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R19_SURCHARGE_RATIO_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R19_INS_RATE_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R20_PIERPASS_NON_USWC_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R20_DROPOFF_HIGH_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R20_EXAM_RECEIPT_'))).toBe(true)
    expect(d7Before.findings.some((f) => f.id.startsWith('R20_TRUCK_WAIT_'))).toBe(true)

    const fixableD7 = getFixableFindings(d7Before.findings, demo7.shipment, demo7.billItems)
    expect(fixableD7).toHaveLength(3) // Exactly R18 penalty + R19 EBS + R20 PierPass
    const { items: d7Fixed, appliedCount: d7Count } = applyAllQuickFixes(
      d7Before.findings,
      demo7.shipment,
      demo7.billItems,
    )
    expect(d7Count).toBe(3)
    expect(d7Fixed.some((i) => i.id === 'eu-3')).toBe(false) // EBS removed
    expect(d7Fixed.some((i) => i.id === 'eu-6')).toBe(false) // PierPass removed
    expect(d7Fixed.some((i) => i.id === 'eu-10')).toBe(false) // Late penalty removed
    expect(d7Fixed.find((i) => i.id === 'eu-5')?.billedAmount).toBe(5100) // Insurance premium preserved!

    const d7After = runFreightAudit({ shipment: demo7.shipment, billItems: d7Fixed })
    expect(d7After.findings.some((f) => f.id.startsWith('R18_LATE_INTEREST_'))).toBe(false)
    expect(d7After.findings.some((f) => f.id.startsWith('R19_BAF_EBS_STACK_'))).toBe(false)
    expect(d7After.findings.some((f) => f.id.startsWith('R20_PIERPASS_NON_USWC_'))).toBe(false)
    expect(d7After.totalHardDisputedMinor).toBeLessThan(d7Before.totalHardDisputedMinor)

    // 2. R12 wrong-lane + R15 dry reefer + R15 mixed container qty fix
    const mixShipment: ShipmentContext = {
      shipmentRef: 'SH-MIX-FIX',
      incoterm: 'CIF',
      userRole: 'seller',
      transportMode: 'FCL',
      containerSize: '40HQ',
      containerCount: 3,
      containerBreakdown: {
        '20GP': 1,
        '40HQ': 2,
      },
      blCount: 1,
      originPortCode: 'CNSHA',
      destinationRegion: 'EUROPE',
      settlementCurrency: 'CNY',
      benchmarkFxRates: { USD: 7.15 },
      fxMarkupThresholdBps: 150,
    }
    const mixItems: BillLineItem[] = [
      {
        id: 'm-ams',
        rawName: 'AMS 美线申报费',
        currency: 'USD',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 35,
        billedAmount: 35,
        billedFxRate: 7.15,
      },
      {
        id: 'm-rf',
        rawName: 'Reefer Plug-In Fee 冷柜插电费',
        currency: 'USD',
        unit: 'per_container',
        quantity: 3,
        unitPrice: 120,
        billedAmount: 360,
        billedFxRate: 7.15,
      },
      {
        id: 'm-thc',
        rawName: 'THC 码头操作费',
        currency: 'CNY',
        unit: 'per_container',
        quantity: 5, // Over-billed vs 3 mixed containers -> R15_MIXED_QTY
        unitPrice: 1000,
        billedAmount: 5000,
      },
    ]
    const mixBefore = runFreightAudit({ shipment: mixShipment, billItems: mixItems })
    const r15QtyFinding = mixBefore.findings.find((f) => f.id === 'R15_MIXED_QTY_m-thc')!
    expect(getQuickFixSuggestion(r15QtyFinding, mixShipment, mixItems)?.actionKind).toBe(
      'FIX_MIXED_CONTAINER_QTY',
    )
    const { items: mixAfterItems, appliedCount: mixCount } = applyAllQuickFixes(
      mixBefore.findings,
      mixShipment,
      mixItems,
    )
    expect(mixCount).toBe(3)
    expect(mixAfterItems).toHaveLength(1)
    expect(mixAfterItems[0]?.id).toBe('m-thc')
    expect(mixAfterItems[0]?.quantity).toBe(3)
    expect(mixAfterItems[0]?.billedAmount).toBe(3000)

    // 3. Demo 6 (CR Express Rail) R17 maritime-on-rail removal + R3 SMGS fix + R2 DOC removal
    const demo6 = DEMO_SCENARIOS.find((d) => d.id === 'demo-rail-crexpress')!
    const d6Before = runFreightAudit({ shipment: demo6.shipment, billItems: demo6.billItems })
    const railMaritimeFinding = d6Before.findings.find((f) => f.id.startsWith('R17_RAIL_MARITIME_'))!
    const singleRemoved = applyQuickFix(railMaritimeFinding, demo6.shipment, demo6.billItems)
    expect(singleRemoved.length).toBe(demo6.billItems.length - 1)
    const { items: d6Fixed } = applyAllQuickFixes(d6Before.findings, demo6.shipment, demo6.billItems)
    const d6After = runFreightAudit({ shipment: demo6.shipment, billItems: d6Fixed })
    expect(d6After.findings.some((f) => f.id.startsWith('R17_RAIL_MARITIME_'))).toBe(false)
    expect(d6After.findings.some((f) => f.ruleId === 'R3_UNIT_MISMATCH')).toBe(false)
    expect(d6After.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(false)

    // 4. Forward-compatible mergeTaxonomyWithDefaults keeps user aliases while backfilling new built-in charges/aliases
    const legacyTaxonomy = {
      ...DEFAULT_RULES_PACK.taxonomy,
      charges: DEFAULT_RULES_PACK.taxonomy.charges
        .filter((c) => c.id !== 'trucking_waiting')
        .map((c) =>
          c.id === 'container_drop_off'
            ? { ...c, aliases: c.aliases.filter((a) => a !== 'DROP-OFF') }
            : c,
        ),
    }
    const withCustomAlias = learnChargeAlias(legacyTaxonomy, 'doc_fee', 'Custom Legacy Doc Alias').taxonomy
    const mergedTax = mergeTaxonomyWithDefaults(withCustomAlias, DEFAULT_RULES_PACK.taxonomy)
    expect(mergedTax.charges.some((c) => c.id === 'trucking_waiting')).toBe(true)
    expect(
      mergedTax.charges.find((c) => c.id === 'container_drop_off')?.aliases.includes('DROP-OFF'),
    ).toBe(true)
    expect(
      mergedTax.charges.find((c) => c.id === 'doc_fee')?.aliases.includes('Custom Legacy Doc Alias'),
    ).toBe(true)
  })

  it('builds XSS-hardened offline HTML5 D&D dossiers for Single (with FMC § 541.5) & Multi-Container Batch in zh/en', () => {
    const demo3 = DEMO_SCENARIOS.find((d) => d.id === 'demo-lax-dd-buyer')!
    const ddInput = demo3.ddSample!
    const ddResult = calculateDD(ddInput)
    const overdueFmc = evaluateFmcCompliance(buildOverdueSampleFmcInput(ddInput), {
      ddResult,
      billedTotalMinor: ddResult.billedTotalMinor ?? ddResult.strictTotalMinor,
      currency: ddInput.currency,
    })

    for (const locale of ['zh', 'en'] as const) {
      const singleHtml = buildSingleDDHtmlReport({
        input: ddInput,
        result: ddResult,
        fmcReport: overdueFmc,
        locale,
        referenceNo: 'BL-<script>alert(1)</script>',
        carrierName: 'MSC "Test" Line',
        companyName: 'Acme & Co',
      })
      expect(singleHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(singleHtml).not.toContain('<script>alert(1)</script>')
      expect(singleHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(singleHtml).toContain('SHA-256:')
      expect(singleHtml).toContain('46 CFR')
      expect(singleHtml).toContain(locale === 'zh' ? '§ 541.5 法定全免' : '§ 541.5 Full Waiver')

      // Batch D&D dossier with FMC late containers + invalid ISO container test
      const batchSummary = calculateDDBatch(getDefaultDDInput(), [
        ...DD_BATCH_DEMO_ROWS,
        {
          id: 'bad-iso',
          containerNo: 'MSCU5284920', // invalid check digit
          dischargeDate: '2026-05-01',
          gateOutFullDate: '2026-05-10',
          emptyReturnDate: '2026-05-15',
          invoiceIssueDate: '2026-07-01', // > 30d FMC late!
          billedAmount: 1500,
        },
      ])
      const batchHtml = buildBatchDDHtmlReport({
        summary: batchSummary,
        locale,
        referenceNo: 'BATCH-<b>XSS</b>',
        templateName: 'USLAX_IMPORT_40HQ_SEPARATE',
      })
      expect(batchHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(batchHtml).not.toContain('<b>XSS</b>')
      expect(batchHtml).toContain('&lt;b&gt;XSS&lt;/b&gt;')
      expect(batchHtml).toContain('MSCU5284920')
      expect(batchHtml).toContain(locale === 'zh' ? 'ISO 6346 校验异常' : 'Invalid ISO 6346')
      expect(batchHtml).toContain('§541.5 LATE')
      expect(batchHtml).toContain('SHA-256:')

      // DDClaimPrintModal SSR includes Export Offline HTML button
      const modalHtml = renderToStaticMarkup(
        <DDClaimPrintModal
          locale={locale}
          workMode="single"
          input={ddInput}
          singleResult={ddResult}
          batchSummary={null}
          fmcReport={overdueFmc}
          onClose={() => {}}
        />,
      )
      expect(modalHtml).toContain(locale === 'zh' ? '导出离线 HTML' : 'Export Offline HTML')
    }
  })

  it('writes offline HTML5 D&D dossiers via Headless CLI `freightlint dd --html-out` for single JSON & batch CSV', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-p43-dd-'))
    try {
      const demo3 = DEMO_SCENARIOS.find((d) => d.id === 'demo-lax-dd-buyer')!
      const singleJsonPath = join(dir, 'single-dd.json')
      const singleHtmlOut = join(dir, 'single-dd.html')
      await writeFile(singleJsonPath, JSON.stringify(demo3.ddSample), 'utf8')

      const singleCli = await runCli([
        'dd',
        singleJsonPath,
        '--lang',
        'zh',
        '--html-out',
        singleHtmlOut,
        '--format',
        'json',
      ])
      expect(singleCli.exitCode).toBe(0)
      const singlePayload = JSON.parse(singleCli.stdout) as { htmlReportFile?: string }
      expect(singlePayload.htmlReportFile).toBe(singleHtmlOut)
      const singleDiskHtml = await readFile(singleHtmlOut, 'utf8')
      expect(singleDiskHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(singleDiskHtml).toContain('纯 UTC 逐日计费与免责台账')
      expect(singleDiskHtml).toContain('SHA-256:')

      const batchCsvPath = join(dir, 'batch-dd.csv')
      const batchHtmlOut = join(dir, 'batch-dd.html')
      await writeFile(
        batchCsvPath,
        [
          'Container No,Discharge Date,Gate Out Full,Empty Return,Invoice Issue Date,Billed Amount',
          'MSCU5284925,2026-05-01,2026-05-12,2026-05-20,2026-07-05,2400',
        ].join('\n'),
        'utf8',
      )
      const batchCli = await runCli([
        'dd',
        batchCsvPath,
        '--template',
        'USLAX_IMPORT_40HQ_SEPARATE',
        '--html-out',
        batchHtmlOut,
      ])
      expect(batchCli.exitCode).toBe(0)
      expect(batchCli.stdout).toContain('Wrote offline HTML D&D dossier:')
      const batchDiskHtml = await readFile(batchHtmlOut, 'utf8')
      expect(batchDiskHtml.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(batchDiskHtml).toContain('MSCU5284925')
      expect(batchDiskHtml).toContain('§541.5 LATE')
      expect(batchDiskHtml).toContain('SHA-256:')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
