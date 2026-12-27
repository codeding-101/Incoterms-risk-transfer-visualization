import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLI_VERSION, runCli } from '@/cli/runner'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import {
  buildSampleDDBatchXlsxBlob,
  buildSampleDualCurrencyXlsxBlob,
  buildSampleXlsxBlob,
} from '@/importers/sampleFiles'

describe('Phase 26: Headless Local FreightLint CLI Engine', () => {
  it('handles --version, --help, unknown commands, and built-in/custom validate-rules cleanly', async () => {
    const ver = await runCli(['--version'])
    expect(ver.exitCode).toBe(0)
    expect(ver.stdout).toBe(`freightlint v${CLI_VERSION}`)

    const help = await runCli(['--help'])
    expect(help.exitCode).toBe(0)
    expect(help.stdout).toContain('freightlint audit')
    expect(help.stdout).toContain('freightlint dd')
    expect(help.stdout).toContain('freightlint validate-rules')

    const unknown = await runCli(['nonexistent'])
    expect(unknown.exitCode).toBe(2)
    expect(unknown.stderr).toContain('Unknown command')

    // Built-in 4 open-source rule packs validation
    const builtInTable = await runCli(['validate-rules'])
    expect(builtInTable.exitCode).toBe(0)
    expect(builtInTable.stdout).toContain('[PASS] taxonomy')
    expect(builtInTable.stdout).toContain('[PASS] ddTariffs')

    const builtInJson = await runCli(['validate-rules', '--format', 'json'])
    expect(builtInJson.exitCode).toBe(0)
    const parsedBuiltIn = JSON.parse(builtInJson.stdout) as { valid: boolean }
    expect(parsedBuiltIn.valid).toBe(true)

    // Invalid custom rule pack JSON returns exitCode 1 with diagnostic path
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-cli-rules-'))
    try {
      const badFile = join(dir, 'custom-port-benchmarks.json')
      await writeFile(
        badFile,
        JSON.stringify({ version: '1.0.0', ports: {} }),
        'utf8',
      )
      const badRes = await runCli(['validate-rules', badFile])
      expect(badRes.exitCode).toBe(1)
      expect(badRes.stdout).toContain('[FAIL]')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('audits single dual-currency .xlsx and directory Monthly SOA batches with table/json/md outputs and --fail-on-error', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-cli-audit-'))
    try {
      const dualBlob = await buildSampleDualCurrencyXlsxBlob()
      const stdBlob = await buildSampleXlsxBlob()
      const dualPath = join(dir, 'dual-currency.xlsx')
      const stdPath = join(dir, 'standard-debit.xlsx')
      await writeFile(dualPath, Buffer.from(await dualBlob.arrayBuffer()))
      await writeFile(stdPath, Buffer.from(await stdBlob.arrayBuffer()))

      // Single-file audit (table + --fail-on-error -> exit 1 due to R2/R3/R5/R12 hard errors)
      const singleFail = await runCli([
        'audit',
        dualPath,
        '--lane',
        'US_WEST',
        '--fx',
        'USD=7.15',
        '--fail-on-error',
      ])
      expect(singleFail.exitCode).toBe(1)
      expect(singleFail.stdout).toContain('COSU639199881')
      expect(singleFail.stdout).toContain('SHA-256:')
      expect(singleFail.stdout).toContain('R12_TRADE_LANE_GEO_AUDIT')

      // Single-file JSON & Markdown outputs without --fail-on-error -> exit 0
      const singleJson = await runCli(['audit', dualPath, '--format', 'json'])
      expect(singleJson.exitCode).toBe(0)
      const jsonObj = JSON.parse(singleJson.stdout) as {
        mode: string
        digest: { shortCode: string }
        report: { totalHardDisputedMinor: number }
      }
      expect(jsonObj.mode).toBe('single')
      expect(jsonObj.digest.shortCode).toMatch(/^[0-9A-F]{4}-/)
      expect(jsonObj.report.totalHardDisputedMinor).toBeGreaterThan(0)

      const singleMd = await runCli(['audit', dualPath, '--format', 'md'])
      expect(singleMd.exitCode).toBe(0)
      expect(singleMd.stdout).toContain('# FreightLint Audit Report')

      // Directory batch Monthly SOA mode with boolean flags placed BEFORE positional path
      const soaPreFlag = await runCli(['audit', '--soa', '--fail-on-error', dir, '--format', 'json'])
      expect(soaPreFlag.exitCode).toBe(1)
      const soaPreObj = JSON.parse(soaPreFlag.stdout) as {
        mode: string
        report: { totalShipments: number }
      }
      expect(soaPreObj.mode).toBe('soa')
      expect(soaPreObj.report.totalShipments).toBeGreaterThanOrEqual(2)

      // Single-bill --rate-cards + --etd matching triggers R4 quote variance
      const rateCardPath = join(dir, 'rate-cards.json')
      await writeFile(
        rateCardPath,
        JSON.stringify([
          {
            id: 'rc-cli-test',
            name: 'CLI Test CNNGB Contract',
            originPortCode: 'CNNGB',
            transportMode: 'FCL',
            containerSize: '40HQ',
            validFrom: '2026-01-01',
            validTo: '2026-12-31',
            items: [
              {
                id: 'rc-1',
                rawName: 'Ocean Freight',
                currency: 'USD',
                unitPrice: 1800,
                unit: 'per_container',
              },
            ],
          },
        ]),
        'utf8',
      )
      const singleWithCard = await runCli([
        'audit',
        dualPath,
        '--port',
        'CNNGB',
        '--etd',
        '2026-05-15',
        '--rate-cards',
        rateCardPath,
        '--format',
        'json',
      ])
      expect(singleWithCard.exitCode).toBe(0)
      const cardObj = JSON.parse(singleWithCard.stdout) as {
        report: { findings: Array<{ ruleId: string }> }
      }
      expect(cardObj.report.findings.some((f) => f.ruleId === 'R4_QUOTE_VARIANCE')).toBe(true)

      // Directory batch Monthly SOA mode across both files
      const soaMd = await runCli(['audit', dir, '--soa', '--format', 'md'])
      expect(soaMd.exitCode).toBe(0)
      expect(soaMd.stdout).toContain('Monthly SOA Audit')
      expect(soaMd.stdout).toContain('COSU639199881')

      const soaJson = await runCli(['audit', dir, '--soa', '--format', 'json', '--fail-on-error'])
      expect(soaJson.exitCode).toBe(1)
      const soaObj = JSON.parse(soaJson.stdout) as {
        mode: string
        report: { totalShipments: number }
      }
      expect(soaObj.mode).toBe('soa')
      expect(soaObj.report.totalShipments).toBeGreaterThanOrEqual(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('verifies D&D single JSON config and multi-container .xlsx batches via CLI', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'freightlint-cli-dd-'))
    try {
      const ddJsonPath = join(dir, 'uslax-dd.json')
      await writeFile(ddJsonPath, JSON.stringify(getDefaultDDInput(), null, 2), 'utf8')

      const singleDd = await runCli(['dd', ddJsonPath, '--fail-on-error'])
      expect(singleDd.exitCode).toBe(1)
      expect(singleDd.stdout).toContain('USD 865.00')
      expect(singleDd.stdout).toContain('USD 1,335.00')

      const batchBlob = await buildSampleDDBatchXlsxBlob()
      const batchPath = join(dir, 'carrier-dd-batch.xlsx')
      await writeFile(batchPath, Buffer.from(await batchBlob.arrayBuffer()))

      const batchDd = await runCli([
        'dd',
        batchPath,
        '--template',
        'USLAX_IMPORT_40HQ_SEPARATE',
        '--format',
        'json',
        '--fail-on-error',
      ])
      expect(batchDd.exitCode).toBe(1)
      const batchObj = JSON.parse(batchDd.stdout) as {
        mode: string
        summary: { containerCount: number; overbilledContainerCount: number }
      }
      expect(batchObj.mode).toBe('batch_dd')
      expect(batchObj.summary.containerCount).toBe(4)
      expect(batchObj.summary.overbilledContainerCount).toBe(3)

      const batchMd = await runCli([
        'dd',
        batchPath,
        '--template',
        'USLAX_IMPORT_40HQ_SEPARATE',
        '--format',
        'md',
      ])
      expect(batchMd.exitCode).toBe(0)
      expect(batchMd.stdout).toContain('# FreightLint Multi-Container D&D Audit')
      expect(batchMd.stdout).toContain('| Container |')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
