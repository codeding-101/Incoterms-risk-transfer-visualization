import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import * as DomainApi from '@/domain'
import { buildExecutiveCfoHtmlFromRecords } from '@/domain/analytics/executiveHtmlReportExporter'
import { computeLedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { computeSpendIntelligence } from '@/domain/analytics/spendIntelligence'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { encryptVaultPayload } from '@/domain/primitives/encryptedVault'
import { computeLedgerAnalytics, createLedgerRecord } from '@/storage/auditLedger'
import { ExecutiveAuditReportModal } from '@/ui/components/ledger/ExecutiveAuditReportModal'

async function collectTsFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      out.push(...(await collectTsFiles(full)))
    } else if (e.isFile() && e.name.endsWith('.ts')) {
      out.push(full)
    }
  }
  return out
}

describe('Phase 47 (v5.0.0): Executive CFO Offline HTML5 Dossier, CLI report & Hexagonal Pure-Domain Gate', () => {
  it('builds XSS-hardened offline HTML5 Executive CFO dossiers from archived ledger records and renders UI button cleanly', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const d2Report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const rec1 = {
      ...createLedgerRecord({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
        report: d2Report,
      }),
      savedAt: '2026-12-10T09:00:00Z',
      disputeStatus: 'disputing' as const,
    }
    const rec2 = {
      ...rec1,
      id: 'rec-2',
      savedAt: '2026-12-18T09:00:00Z',
      disputeStatus: 'recovered' as const,
      actualRecoveredMinor: rec1.totalHardDisputedMinor,
    }

    for (const locale of ['zh', 'en'] as const) {
      const { html, intelligence, accrual } = buildExecutiveCfoHtmlFromRecords([rec1, rec2], {
        companyName: 'Acme <script>alert(1)</script> Global',
        periodLabel: '2026-12',
        preparedBy: 'CFO Office',
        locale,
        asOfDate: '2026-12-29',
      })
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(html).not.toContain('<script>alert(1)</script>')
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(html).toContain('SHA-256:')
      expect(html).toContain('Pacific Link Freight')
      expect(html).toContain(locale === 'zh' ? 'R1–R20 规则核减金额贡献榜' : 'R1–R20 Rule Savings Attribution Pareto')
      expect(html).toContain(locale === 'zh' ? '月末未闭环暂估与异议账龄汇总' : 'Month-End Open Accrual & Dispute Aging Summary')
      expect(intelligence.totalAudits).toBe(2)
      expect(accrual.openShipments).toHaveLength(1)

      const analytics = computeLedgerAnalytics([rec1, rec2])
      const visual = computeLedgerVisualAnalytics([rec1, rec2])
      const intel = computeSpendIntelligence([rec1, rec2], analytics.forwarderStats)
      const modalHtml = renderToStaticMarkup(
        <ExecutiveAuditReportModal
          locale={locale}
          analytics={analytics}
          intelligence={intel}
          visualAnalytics={visual}
          records={[rec1, rec2]}
          onClose={() => {}}
        />,
      )
      expect(modalHtml).toContain(locale === 'zh' ? '导出离线 HTML' : 'Export HTML')
    }
  })

  it('runs Headless CLI `freightlint report` on plaintext JSON & AES-256-GCM .flvault', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-p47-report-'))
    try {
      const demo2 = DEMO_SCENARIOS[1]!
      const d2Report = runFreightAudit({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
      })
      const rec = {
        ...createLedgerRecord({
          shipment: demo2.shipment,
          billItems: demo2.billItems,
          quoteItems: demo2.quoteItems,
          report: d2Report,
        }),
        savedAt: '2026-12-15T08:00:00Z',
        disputeStatus: 'disputing' as const,
      }
      const backupJson = JSON.stringify({ ledgerRecords: [rec] })
      const plainPath = join(dir, 'backup.json')
      const vaultPath = join(dir, 'vault.flvault')
      const outPlainHtml = join(dir, 'cfo-plain.html')
      const outVaultHtml = join(dir, 'cfo-vault.html')
      await writeFile(plainPath, backupJson, 'utf8')
      const envelope = await encryptVaultPayload(backupJson, 'v5-cfo-pass', { iterations: 20_000 })
      await writeFile(vaultPath, JSON.stringify(envelope), 'utf8')

      const resPlain = await runCli([
        'report',
        plainPath,
        '--period',
        '2026-12',
        '--company',
        'Pacific Export Ltd',
        '--out',
        outPlainHtml,
        '--format',
        'json',
      ])
      expect(resPlain.exitCode).toBe(0)
      const parsedPlain = JSON.parse(resPlain.stdout) as {
        mode: string
        totalAudits: number
        htmlReportFile?: string
      }
      expect(parsedPlain.mode).toBe('report')
      expect(parsedPlain.totalAudits).toBe(1)
      expect(parsedPlain.htmlReportFile).toBe(outPlainHtml)
      const plainHtml = await readFile(outPlainHtml, 'utf8')
      expect(plainHtml).toContain('Pacific Export Ltd')
      expect(plainHtml).toContain('SHA-256:')

      const resVault = await runCli([
        'report',
        vaultPath,
        '--passphrase',
        'v5-cfo-pass',
        '--lang',
        'zh',
        '--out',
        outVaultHtml,
      ])
      expect(resVault.exitCode).toBe(0)
      expect(resVault.stdout).toContain('Executive CFO Audit Dossier')
      expect(resVault.stdout).toContain('Wrote offline HTML Executive CFO dossier:')
      const vaultHtml = await readFile(outVaultHtml, 'utf8')
      expect(vaultHtml).toContain('国际物流运费审计与货代合规续约评估报告')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('enforces pure hexagonal domain boundaries across every file in src/domain/ and validates barrel exports', async () => {
    // Public barrel exports cover v5.0 core engines
    expect(typeof DomainApi.runFreightAudit).toBe('function')
    expect(typeof DomainApi.buildNegotiationPlaybook).toBe('function')
    expect(typeof DomainApi.computeMonthEndAccrual).toBe('function')
    expect(typeof DomainApi.buildExecutiveCfoHtmlFromRecords).toBe('function')
    expect(typeof DomainApi.buildSingleDDHtmlReport).toBe('function')
    expect(typeof DomainApi.buildQuoteCompareHtmlReport).toBe('function')
    expect(typeof DomainApi.mergeTaxonomyWithDefaults).toBe('function')

    const domainFiles = await collectTsFiles(resolve(process.cwd(), 'src', 'domain'))
    expect(domainFiles.length).toBeGreaterThanOrEqual(40)

    const forbiddenPatterns = [
      /from\s+['"]@\/ui\//,
      /from\s+['"]@\/storage\//,
      /from\s+['"]react['"]/,
      /\bwindow\.[A-Za-z_$]/,
      /\bdocument\.[A-Za-z_$]/,
      /\blocalStorage\b/,
    ]

    for (const file of domainFiles) {
      const content = await readFile(file, 'utf8')
      for (const pat of forbiddenPatterns) {
        expect(pat.test(content), `Forbidden UI/DOM/Storage reference ${pat} in ${file}`).toBe(
          false,
        )
      }
    }
  })
})
