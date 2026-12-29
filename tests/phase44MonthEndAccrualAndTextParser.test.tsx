import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import {
  buildOverdueFollowUpDigest,
  computeMonthEndAccrual,
  serializeAccrualGlToCsv,
  type AccrualLedgerRecordInput,
} from '@/domain/accounting/monthEndAccrual'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { encryptVaultPayload } from '@/domain/primitives/encryptedVault'
import { parseFreightText } from '@/importers/textParser'
import { createLedgerRecord } from '@/storage/auditLedger'
import { MonthEndAccrualPanel } from '@/ui/components/ledger/MonthEndAccrualPanel'

const SAMPLE_RECORDS: AccrualLedgerRecordInput[] = [
  {
    id: 'a-1',
    savedAt: '2026-12-26T09:00:00Z', // 3 days old (0_7d)
    shipmentRef: 'SH-DEC-01',
    forwarderName: 'Pacific Link Freight',
    settlementCurrency: 'CNY',
    totalBilledMinor: 6818175,
    totalHardDisputedMinor: 1215100,
    auditedPayableMinor: 5603075,
    disputeStatus: 'disputing',
  },
  {
    id: 'a-2',
    savedAt: '2026-12-10T09:00:00Z', // 19 days old (8_30d)
    shipmentRef: 'SH-DEC-02',
    forwarderName: 'Pacific Link Freight',
    settlementCurrency: 'CNY',
    totalBilledMinor: 2500000,
    totalHardDisputedMinor: 500000,
    auditedPayableMinor: 2000000,
    disputeStatus: 'pending',
  },
  {
    id: 'a-3',
    savedAt: '2026-11-15T09:00:00Z', // 44 days old (over_30d) + CSV injection test + JPY zero-decimal
    shipmentRef: 'JP-NOV-03',
    forwarderName: '=CMD|Tokyo Logistics',
    settlementCurrency: 'JPY',
    totalBilledMinor: 180000,
    totalHardDisputedMinor: 30000,
    auditedPayableMinor: 150000,
    disputeStatus: 'disputing',
  },
  {
    id: 'a-4',
    savedAt: '2026-12-20T09:00:00Z', // Closed/recovered — excluded from open accrual!
    shipmentRef: 'SH-DEC-04',
    forwarderName: 'Pacific Link Freight',
    settlementCurrency: 'CNY',
    totalBilledMinor: 3000000,
    totalHardDisputedMinor: 400000,
    auditedPayableMinor: 2600000,
    disputeStatus: 'recovered',
    actualRecoveredMinor: 350000,
  },
  {
    id: 'a-5',
    savedAt: '2026-12-22T09:00:00Z', // Closed/settled
    shipmentRef: 'SH-DEC-05',
    forwarderName: 'Clean Carrier',
    settlementCurrency: 'CNY',
    totalBilledMinor: 1000000,
    totalHardDisputedMinor: 0,
    auditedPayableMinor: 1000000,
    disputeStatus: 'settled',
  },
]

describe('Phase 44 (v4.7.0): Month-End Freight Accrual, CLI accrue & Text Parser Upgrades', () => {
  it('computes balanced multi-currency month-end accruals, UTC aging buckets, formula-safe CSV (JPY-aware) & follow-up digest', () => {
    const reportAll = computeMonthEndAccrual(SAMPLE_RECORDS, {
      period: 'all',
      asOfDate: '2026-12-29',
      standard: 'CAS_CN',
    })
    expect(reportAll.totalMatchedRecords).toBe(5)
    expect(reportAll.availablePeriods).toEqual(['2026-12', '2026-11'])
    expect(reportAll.openShipments).toHaveLength(3)
    expect(reportAll.agingCounts).toEqual({ '0_7d': 1, '8_30d': 1, over_30d: 1 })
    expect(reportAll.overdueCount).toBe(2)
    expect(reportAll.isBalancedByCurrency).toEqual({ CNY: true, JPY: true })

    const cnySummary = reportAll.currencySummaries.find((c) => c.currency === 'CNY')!
    expect(cnySummary.openCount).toBe(2)
    expect(cnySummary.closedCount).toBe(2)
    expect(cnySummary.openAccrualPayableMinor).toBe(7603075) // 56030.75 + 20000.00
    expect(cnySummary.openDisputedReserveMinor).toBe(1715100) // 12151.00 + 5000.00
    expect(cnySummary.realizedRecoveryMinor).toBe(350000)

    // CSV export: UTF-8 BOM, CSV formula neutralization ('=CMD...), JPY zero-decimal (150000, NOT 150000.00)
    const csvZh = serializeAccrualGlToCsv(reportAll, 'zh')
    expect(csvZh.startsWith('\uFEFF')).toBe(true)
    expect(csvZh).toContain("'=CMD|Tokyo Logistics")
    expect(csvZh).toContain('76030.75')
    expect(csvZh).toContain(',150000,')
    expect(csvZh).not.toContain('150000.00')
    expect(csvZh).toContain(reportAll.evidenceStamp.shortCode)

    // Period filtering + IFRS_GAAP accounts
    const decIfrs = computeMonthEndAccrual(SAMPLE_RECORDS, {
      period: '2026-12',
      asOfDate: '2026-12-29',
      standard: 'IFRS_GAAP',
    })
    expect(decIfrs.openShipments).toHaveLength(2)
    expect(decIfrs.glLines[0]?.accountCode).toBe('5110.90')
    expect(decIfrs.glLines[1]?.accountCode).toBe('2110.90')

    // Follow-up chase digest (zh & en + empty threshold)
    const digestZh = buildOverdueFollowUpDigest(reportAll, { locale: 'zh', minAgeDays: 7 })
    expect(digestZh).toContain('SH-DEC-02')
    expect(digestZh).toContain('JP-NOV-03')
    expect(digestZh).not.toContain('SH-DEC-01') // 3d old < 7d minAge
    expect(digestZh).toContain('[超30天加急]')

    const digestEn = buildOverdueFollowUpDigest(reportAll, { locale: 'en', minAgeDays: 100 })
    expect(digestEn).toContain('No open disputes aged >= 100')
  })

  it('parses percentage-rate lines, 40RF reefer units & negative/parenthesized credit reversals in textParser', () => {
    const raw = [
      'Marine Cargo Insurance 0.85% CNY 5,100',
      '空运燃油附加费 25% = USD 450 @7.15',
      'Freight VAT\t6%\tCNY 360',
      'Reefer Plug-In USD 120/40RF x2',
      'THC 冲红 -1150 CNY',
      'Credit Note (250.00) USD',
    ].join('\n')

    const drafts = parseFreightText(raw, { defaultCurrency: 'CNY' })
    expect(drafts).toHaveLength(6)

    expect(drafts[0]?.unit).toBe('percentage')
    expect(drafts[0]?.unitPrice).toBe(0.85)
    expect(drafts[0]?.billedAmount).toBe(5100)
    expect(drafts[0]?.canonicalId).toBe('marine_insurance')

    expect(drafts[1]?.unit).toBe('percentage')
    expect(drafts[1]?.unitPrice).toBe(25)
    expect(drafts[1]?.billedAmount).toBe(450)
    expect(drafts[1]?.currency).toBe('USD')
    expect(drafts[1]?.billedFxRate).toBe(7.15)

    expect(drafts[2]?.unit).toBe('percentage')
    expect(drafts[2]?.unitPrice).toBe(6)
    expect(drafts[2]?.billedAmount).toBe(360)

    expect(drafts[3]?.unit).toBe('per_container')
    expect(drafts[3]?.quantity).toBe(2)
    expect(drafts[3]?.billedAmount).toBe(240)

    expect(drafts[4]?.billedAmount).toBe(-1150)
    expect(drafts[5]?.billedAmount).toBe(-250)
    expect(drafts[5]?.currency).toBe('USD')
  })

  it('runs Headless CLI `freightlint accrue` on plaintext JSON & AES-256-GCM .flvault and renders MonthEndAccrualPanel cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-p44-accrue-'))
    try {
      const backupJson = JSON.stringify({ ledgerRecords: SAMPLE_RECORDS })
      const plainPath = join(dir, 'backup.json')
      const vaultPath = join(dir, 'vault.flvault')
      const csvOut = join(dir, 'accrual.csv')
      const mdOut = join(dir, 'chase.md')
      await writeFile(plainPath, backupJson, 'utf8')
      const envelope = await encryptVaultPayload(backupJson, 'accrual-pass-2026', {
        iterations: 20_000,
      })
      await writeFile(vaultPath, JSON.stringify(envelope), 'utf8')

      // 1. Plaintext JSON with --fail-on-error catches >30d overdue JP-NOV-03 -> exitCode 1
      const plainRes = await runCli([
        'accrue',
        plainPath,
        '--as-of',
        '2026-12-29',
        '--out',
        csvOut,
        '--fail-on-error',
      ])
      expect(plainRes.exitCode).toBe(1)
      expect(plainRes.stdout).toContain('Month-End Freight Accrual')
      expect(plainRes.stdout).toContain('>30d: 1')
      const diskCsv = await readFile(csvOut, 'utf8')
      expect(diskCsv.startsWith('\uFEFF')).toBe(true)
      expect(diskCsv).toContain('76030.75')

      // 2. AES-256-GCM .flvault with --period 2026-12 & --format md
      const vaultRes = await runCli([
        'accrue',
        vaultPath,
        '--passphrase',
        'accrual-pass-2026',
        '--period',
        '2026-12',
        '--as-of',
        '2026-12-29',
        '--standard',
        'IFRS_GAAP',
        '--lang',
        'zh',
        '--format',
        'md',
        '--out',
        mdOut,
      ])
      expect(vaultRes.exitCode).toBe(0)
      expect(vaultRes.stdout).toContain('月末运费异议与 Credit Note 催办清单')
      const diskMd = await readFile(mdOut, 'utf8')
      expect(diskMd).toContain('SH-DEC-01')
      expect(diskMd).not.toContain('JP-NOV-03') // filtered out by --period 2026-12

      // 3. SSR rendering of MonthEndAccrualPanel in zh & en (open & all-settled states)
      const demo2 = DEMO_SCENARIOS[1]!
      const d2Report = runFreightAudit({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
      })
      const openRec = createLedgerRecord({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
        report: d2Report,
      })
      const settledRec = { ...openRec, id: 'settled-1', disputeStatus: 'settled' as const }

      for (const locale of ['zh', 'en'] as const) {
        const htmlOpen = renderToStaticMarkup(
          <MonthEndAccrualPanel locale={locale} records={[openRec]} />,
        )
        expect(htmlOpen).toContain(locale === 'zh' ? '导出暂估凭证 CSV' : 'Export Accrual GL CSV')
        expect(htmlOpen).toContain('Pacific Link Freight')

        const htmlEmpty = renderToStaticMarkup(
          <MonthEndAccrualPanel locale={locale} records={[settledRec]} />,
        )
        expect(htmlEmpty).toContain(
          locale === 'zh' ? '无未闭环月末暂估敞口' : 'zero open month-end accrual exposure',
        )
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
