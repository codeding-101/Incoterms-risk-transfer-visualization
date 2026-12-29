import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { parseCsvBuffer } from '@/importers/csvImporter'
import { parseDDBatchRowsFromTable } from '@/importers/ddBatchParser'
import { extractDebitNoteMetadata } from '@/importers/debitNoteMetadata'

const ROOT = resolve(process.cwd())

describe('Phase 49 (v5.2.0): Architecture Diet Gate, Open-Source Docs & Sanitized Examples', () => {
  it('enforces <= 500 LOC ceiling on the 4 refactored primary UI files', async () => {
    const targets = [
      'src/App.tsx',
      'src/ui/components/SettingsAndExtensionsModal.tsx',
      'src/ui/components/BillEditorTable.tsx',
      'src/ui/components/ledger/LedgerView.tsx',
    ]

    for (const rel of targets) {
      const content = await readFile(resolve(ROOT, rel), 'utf8')
      const lineCount = content.split(/\r?\n/).length
      expect(lineCount, `${rel} exceeded 500 LOC (${lineCount})`).toBeLessThanOrEqual(500)
    }
  })

  it('round-trips examples/sample-debit-note.csv cleanly through importers and headless CLI audit', async () => {
    const csvPath = resolve(ROOT, 'examples/sample-debit-note.csv')
    const rawBuf = await readFile(csvPath)
    const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength)

    const sheets = await parseCsvBuffer(ab, 'sample-debit-note.csv')
    expect(sheets).toHaveLength(1)

    const mapping = detectColumnMapping(sheets[0]!)
    expect(mapping.headerRowIndex).toBe(2)

    const meta = extractDebitNoteMetadata(sheets[0]!, mapping.headerRowIndex)
    expect(meta.shipmentRef).toBe('NGB-DEMO-20261229')
    expect(meta.originPortCode).toBe('CNNGB')
    expect(meta.destinationRegion).toBe('US_WEST')
    expect(meta.incoterm).toBe('CIF')
    expect(meta.containerCount).toBe(3)
    expect(meta.containerSize).toBe('40HQ')

    const mapped = applyColumnMapping(sheets[0]!, mapping, {
      shipment: { transportMode: 'FCL', containerCount: 3, settlementCurrency: 'CNY' },
    })
    // 7 real charge rows; 2 currency footer rows ("Total USD", "Total CNY") skipped cleanly
    expect(mapped.rows).toHaveLength(7)
    expect(mapped.skippedRows.filter((s) => s.reason === 'footer')).toHaveLength(2)

    // Headless CLI JSON audit against the exact same example file
    const cliRes = await runCli([
      'audit',
      csvPath,
      '--port',
      'CNNGB',
      '--region',
      'US_WEST',
      '--fx',
      'USD=7.15,EUR=7.75',
      '--format',
      'json',
    ])
    expect(cliRes.exitCode).toBe(0)
    const parsed = JSON.parse(cliRes.stdout) as {
      report: { findings: Array<{ ruleId: string }>; totalHardDisputedMinor: number }
    }
    const ruleIds = new Set(parsed.report.findings.map((f) => f.ruleId))
    expect(ruleIds.has('R2_DUPLICATE')).toBe(true)
    expect(ruleIds.has('R3_UNIT_MISMATCH')).toBe(true)
    expect(ruleIds.has('R5_FX_MARKUP')).toBe(true)
    expect(ruleIds.has('R12_TRADE_LANE_GEO_AUDIT')).toBe(true)
    expect(parsed.report.totalHardDisputedMinor).toBeGreaterThan(0)
  })

  it('round-trips examples/sample-dd-batch.csv cleanly through D&D batch importer and headless CLI dd', async () => {
    const csvPath = resolve(ROOT, 'examples/sample-dd-batch.csv')
    const rawBuf = await readFile(csvPath)
    const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength)

    const sheets = await parseCsvBuffer(ab, 'sample-dd-batch.csv')
    const parsedRows = parseDDBatchRowsFromTable(sheets[0]!.rows)
    expect(parsedRows).toHaveLength(4)
    expect(parsedRows[0]!.containerNo).toBe('MSCU4829103')
    expect(parsedRows[0]!.invoiceIssueDate).toBe('2026-07-17')

    const cliRes = await runCli([
      'dd',
      csvPath,
      '--template',
      'USLAX_IMPORT_40HQ_SEPARATE',
      '--format',
      'json',
    ])
    expect(cliRes.exitCode).toBe(0)
    const ddJson = JSON.parse(cliRes.stdout) as {
      mode: string
      summary: { totalRecoverableMinor: number; fmcLateContainerCount: number }
    }
    expect(ddJson.mode).toBe('batch_dd')
    expect(ddJson.summary.totalRecoverableMinor).toBeGreaterThan(0)
    expect(ddJson.summary.fmcLateContainerCount).toBeGreaterThanOrEqual(1)
  })

  it('keeps streamlined README.md and split docs/RULES.md, docs/CLI.md & release notes in sync', async () => {
    const readme = await readFile(resolve(ROOT, 'README.md'), 'utf8')
    const rulesDoc = await readFile(resolve(ROOT, 'docs/RULES.md'), 'utf8')
    const cliDoc = await readFile(resolve(ROOT, 'docs/CLI.md'), 'utf8')
    const releaseNotes = await readFile(resolve(ROOT, 'docs/RELEASE_NOTES_v5.2.0.md'), 'utf8')

    expect(readme.split(/\r?\n/).length).toBeLessThanOrEqual(140)
    expect(readme).toContain('docs/RULES.md')
    expect(readme).toContain('docs/CLI.md')
    expect(readme).toContain('examples/sample-debit-note.csv')
    expect(readme).toContain('examples/sample-dd-batch.csv')
    expect(rulesDoc).toContain('R1_ARITHMETIC')
    expect(rulesDoc).toContain('R20_TRUCKING_AND_EXAM_AUDIT')
    expect(cliDoc).toContain('freightlint.mjs audit')
    expect(cliDoc).toContain('freightlint.mjs report')
    expect(releaseNotes).toContain('v5.2.0')
  })
})
