import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { CLI_VERSION, runCli } from '@/cli/runner'
import {
  buildSampleDDBatchXlsxBlob,
  buildSampleDualCurrencyXlsxBlob,
  buildSampleXlsxBlob,
} from '@/importers/sampleFiles'

describe('Phase 31: Enterprise CLI (--out .xlsx, --policies, --mode & OASIS SARIF 2.1.0)', () => {
  it('writes styled Single-Bill and Monthly SOA dispute .xlsx workbooks and SARIF 2.1.0 logs via CLI --out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-p31-audit-'))
    try {
      const inputDir = join(dir, 'invoices')
      const outDir = join(dir, 'reports')

      const dualBlob = await buildSampleDualCurrencyXlsxBlob()
      const dualPath = join(dir, 'dual.xlsx')
      await writeFile(dualPath, Buffer.from(await dualBlob.arrayBuffer()))

      const stdBlob = await buildSampleXlsxBlob()
      const stdPath = join(dir, 'std.xlsx')
      await writeFile(stdPath, Buffer.from(await stdBlob.arrayBuffer()))

      // 1. Single-bill --out dispute.xlsx
      const singleXlsxOut = join(outDir, 'single-dispute.xlsx')
      const singleRes = await runCli([
        'audit',
        dualPath,
        '--lang',
        'en',
        '--out',
        singleXlsxOut,
        '--fail-on-error',
      ])
      expect(singleRes.exitCode).toBe(1)
      expect(singleRes.stdout).toContain('Wrote dispute workbook:')

      const wb1 = new ExcelJS.Workbook()
      await wb1.xlsx.readFile(singleXlsxOut)
      expect(wb1.worksheets.length).toBeGreaterThanOrEqual(1)
      expect(wb1.worksheets[0]!.name).toBe('Audit Summary')

      // 2. Single-bill SARIF 2.1.0 auto-inferred from .sarif extension
      const sarifOut = join(outDir, 'single.sarif')
      const sarifRes = await runCli(['audit', dualPath, '--out', sarifOut])
      expect(sarifRes.exitCode).toBe(0)
      const sarifRaw = await readFile(sarifOut, 'utf8')
      const sarif = JSON.parse(sarifRaw) as {
        version: string
        $schema: string
        runs: Array<{
          tool: { driver: { name: string; version: string; rules: unknown[] } }
          properties: { sha256ShortCode: string; mode: string }
          results: Array<{ ruleId: string; level: string }>
        }>
      }
      expect(sarif.version).toBe('2.1.0')
      expect(sarif.$schema).toContain('sarif-2.1.0')
      expect(sarif.runs[0]!.tool.driver.name).toBe('FreightLint')
      expect(sarif.runs[0]!.tool.driver.version).toBe(CLI_VERSION)
      expect(sarif.runs[0]!.properties.mode).toBe('single')
      expect(sarif.runs[0]!.properties.sha256ShortCode).toMatch(/^[0-9A-F]{4}-/)
      expect(sarif.runs[0]!.results.length).toBeGreaterThan(0)

      // 3. Directory Monthly SOA --out soa-dispute.xlsx + --format sarif
      await writeFile(join(dir, 'batch-a.xlsx'), Buffer.from(await dualBlob.arrayBuffer()))
      const soaXlsxOut = join(outDir, 'soa-dispute.xlsx')
      const soaRes = await runCli([
        'audit',
        dir,
        '--soa',
        '--out',
        soaXlsxOut,
        '--format',
        'json',
      ])
      expect(soaRes.exitCode).toBe(0)
      const soaJson = JSON.parse(soaRes.stdout) as { outputFile: string; mode: string }
      expect(soaJson.mode).toBe('soa')
      expect(soaJson.outputFile).toContain('soa-dispute.xlsx')

      const wbSoa = new ExcelJS.Workbook()
      await wbSoa.xlsx.readFile(soaXlsxOut)
      expect(wbSoa.worksheets.length).toBe(2)

      const soaSarifOut = join(outDir, 'soa.sarif')
      const soaSarifRes = await runCli([
        'audit',
        dir,
        '--soa',
        '--format',
        'sarif',
        '--out',
        soaSarifOut,
      ])
      expect(soaSarifRes.exitCode).toBe(0)
      const soaSarif = JSON.parse(await readFile(soaSarifOut, 'utf8')) as {
        version: string
        runs: Array<{ properties: { mode: string; totalShipments: number }; results: unknown[] }>
      }
      expect(soaSarif.version).toBe('2.1.0')
      expect(soaSarif.runs[0]!.properties.mode).toBe('soa')
      expect(soaSarif.runs[0]!.properties.totalShipments).toBeGreaterThanOrEqual(2)
      expect(soaSarif.runs[0]!.results.length).toBeGreaterThan(0)
      void inputDir
      void stdPath
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('applies --policies (R14) and --mode RAIL (R17) in CLI and exports Multi-Container D&D --out .xlsx', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-p31-pol-dd-'))
    try {
      // Synthetic Rail CSV with maritime LSS (R17) + company-blocked Expedite Fee (R14)
      const railCsv = join(dir, 'rail-bill.csv')
      await writeFile(
        railCsv,
        [
          'Charge Name,Currency,Unit Price,Qty,Unit,FX Rate,Amount',
          'CR Express Rail Freight,USD,5000,1,per_container,7.15,35750',
          'LSS Low Sulphur Surcharge,USD,120,1,per_container,7.15,858',
          'Urgent Expedite Surcharge,CNY,600,1,per_shipment,1,600',
        ].join('\n'),
        'utf8',
      )

      const policiesPath = join(dir, 'policies.json')
      await writeFile(
        policiesPath,
        JSON.stringify({
          customPolicies: [
            {
              id: 'pol-block-expedite',
              name: 'Block Expedite Fee',
              enabled: true,
              action: 'BLOCK_CHARGE',
              severity: 'error',
              keywordPattern: 'EXPEDITE|加急',
            },
          ],
        }),
        'utf8',
      )

      const railRes = await runCli([
        'audit',
        railCsv,
        '--mode',
        'RAIL',
        '--policies',
        policiesPath,
        '--format',
        'json',
        '--fail-on-error',
      ])
      expect(railRes.exitCode).toBe(1)
      const railJson = JSON.parse(railRes.stdout) as {
        shipment: { transportMode: string }
        report: { findings: Array<{ ruleId: string }> }
      }
      expect(railJson.shipment.transportMode).toBe('RAIL')
      expect(railJson.report.findings.some((f) => f.ruleId === 'R17_EXPRESS_AND_RAIL_AUDIT')).toBe(
        true,
      )
      expect(railJson.report.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY')).toBe(true)

      // Multi-container D&D batch --out .xlsx
      const ddBlob = await buildSampleDDBatchXlsxBlob()
      const ddIn = join(dir, 'dd-in.xlsx')
      const ddOut = join(dir, 'out', 'dd-dispute.xlsx')
      await writeFile(ddIn, Buffer.from(await ddBlob.arrayBuffer()))

      const ddRes = await runCli([
        'dd',
        ddIn,
        '--template',
        'USLAX_IMPORT_40HQ_SEPARATE',
        '--out',
        ddOut,
        '--fail-on-error',
      ])
      expect(ddRes.exitCode).toBe(1)
      expect(ddRes.stdout).toContain('Wrote D&D dispute workbook:')

      const wbDd = new ExcelJS.Workbook()
      await wbDd.xlsx.readFile(ddOut)
      expect(wbDd.worksheets.length).toBeGreaterThanOrEqual(1)
      expect(wbDd.worksheets[0]!.name).toBe('Container D&D Audit')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
