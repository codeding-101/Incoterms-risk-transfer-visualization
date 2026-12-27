import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_RULES_PACK } from '@/rules'
import { DD_BATCH_DEMO_ROWS } from '@/demos/ddBatchDemo'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { mergeMappedSheets } from '@/importers/batchSheetMerger'
import type { ParsedSheet, SavedMappingPreset } from '@/importers/tabularTypes'
import {
  findMatchingPreset,
  fingerprintHeaderRow,
} from '@/storage/mappingPresets'
import {
  buildDDBatchDisputeText,
  buildDDBatchDisputeWorkbook,
} from '@/exporters/ddBatchExport'
import { DDBatchPanel } from '@/ui/components/dd/DDBatchPanel'
import { DDClaimPrintModal } from '@/ui/components/dd/DDClaimPrintModal'

const NOOP = () => {}
const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑/

describe('Phase 25: Header-Fingerprint Auto-Preset Recall, Multi-Sheet/Multi-File SOA Merge & Batch D&D FMC Scan', () => {
  it('fingerprints header rows and auto-recalls saved forwarder presets even when title banners shift row index', () => {
    const headerRow = ['费用项目', '币种', '单价', '数量', '原币金额', '汇率', '折合人民币']
    const fp = fingerprintHeaderRow(headerRow)
    expect(fp.length).toBe(7)

    const savedPresets: SavedMappingPreset[] = [
      {
        id: 'preset-plf',
        name: 'Pacific Link 标准账单',
        headerFingerprint: fp,
        mapping: {
          headerRowIndex: 0,
          columns: {
            0: 'rawName',
            1: 'currency',
            2: 'unitPrice',
            3: 'quantity',
            4: 'billedAmount',
            5: 'billedFxRate',
            6: 'billedSettlementAmount',
          },
        },
        updatedAt: '2026-12-27T00:00:00.000Z',
      },
    ]

    // Incoming sheet has 2 title banner rows before the matching header at row 2!
    const shiftedSheet: ParsedSheet = {
      name: 'DebitNote',
      sourceType: 'xlsx',
      rows: [
        ['PACIFIC LINK FREIGHT CO., LTD.'],
        ['B/L NO: PLF20261227', '2x40HQ', 'CIF', 'POL: CNNGB'],
        ['费用项目', '币种', '单价', '数量', '原币金额', '汇率', '折合人民币'],
        ['Ocean Freight All-In', 'USD', '2400', '2', '4800', '7.45', '35760'],
      ],
    }

    const hit = findMatchingPreset(shiftedSheet, savedPresets)
    expect(hit).not.toBeNull()
    expect(hit!.preset.id).toBe('preset-plf')
    expect(hit!.matchedHeaderRowIndex).toBe(2)
    expect(hit!.score).toBe(1)

    // Completely unrelated sheet must NOT falsely match
    const unrelatedSheet: ParsedSheet = {
      name: 'PackingList',
      sourceType: 'csv',
      rows: [
        ['SKU', 'Cartons', 'Length_CM', 'Width_CM', 'Height_CM', 'Gross_KG'],
        ['A100', '50', '60', '40', '40', '800'],
      ],
    }
    expect(findMatchingPreset(unrelatedSheet, savedPresets)).toBeNull()
  })

  it('merges multi-sheet & multi-file Debit Notes into a unified Monthly SOA with per-file B/L auto-tagging', () => {
    const preset: SavedMappingPreset = {
      id: 'p-dual',
      name: '双币种货代模板',
      headerFingerprint: fingerprintHeaderRow(['费用名称', '单位', '数量', 'USD金额', 'RMB金额', '汇率']),
      mapping: {
        headerRowIndex: 1,
        columns: {
          0: 'rawName',
          1: 'unit',
          2: 'quantity',
          3: 'usdAmount',
          4: 'cnyAmount',
          5: 'billedFxRate',
        },
      },
      updatedAt: '2026-12-27T00:00:00.000Z',
    }

    const sheetA: ParsedSheet = {
      name: 'BL1 · Sheet1',
      sourceType: 'xlsx',
      rows: [
        ['B/L NO: COSU639199881', 'POL: CNNGB', '2x40HQ', 'CIF'],
        ['费用名称', '单位', '数量', 'USD金额', 'RMB金额', '汇率'],
        ['Ocean Freight All-In', 'per_container', '2', '4800', '', '7.45'],
        ['THC 起运港码头费', 'per_container', '2', '', '2300', ''],
      ],
    }

    const sheetB: ParsedSheet = {
      name: 'BL2 · Sheet1',
      sourceType: 'xlsx',
      rows: [
        ['B/L NO: MAEU882910002', 'POL: CNSHA', '1x40HQ', 'CIF'],
        ['费用名称', '单位', '数量', 'USD金额', 'RMB金额', '汇率'],
        ['Ocean Freight', 'per_container', '1', '2350', '', '7.18'],
        ['DOC 文件费', 'per_bl', '1', '', '450', ''],
      ],
    }

    const merged = mergeMappedSheets([sheetA, sheetB], {
      target: 'soa',
      presets: [preset],
      shipment: { settlementCurrency: 'CNY', transportMode: 'FCL', containerCount: 2 },
      rulesPack: DEFAULT_RULES_PACK,
      fallbackBlLabels: ['bill-a.xlsx', 'bill-b.xlsx'],
    })

    expect(merged.rows).toHaveLength(4)
    expect(merged.autoMatchedPresetNames).toEqual(['双币种货代模板'])
    expect(merged.perSheetSummaries).toHaveLength(2)
    expect(merged.perSheetSummaries[0]?.detectedBlNo).toBe('COSU639199881')
    expect(merged.perSheetSummaries[1]?.detectedBlNo).toBe('MAEU882910002')

    // Feed merged rows directly into runBatchSoaAudit -> groups into 2 distinct B/Ls cleanly!
    const soaReport = runBatchSoaAudit({
      defaultShipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: merged.rows.map((r) => r.item),
    })
    expect(soaReport.totalShipments).toBe(2)
    expect(soaReport.shipments.map((s) => s.blNo).sort()).toEqual([
      'COSU639199881',
      'MAEU882910002',
    ])
  })

  it('scans per-container FMC 46 CFR Part 541 30-day statutory clock across multi-container D&D batches and exports cleanly', async () => {
    const baseInput = getDefaultDDInput()
    const batch = calculateDDBatch(baseInput, DD_BATCH_DEMO_ROWS)

    expect(batch.fmcScannedCount).toBe(4)
    expect(batch.fmcLateContainerCount).toBe(1)
    expect(batch.totalFmcStatutoryWaiverMinor).toBe(220000) // MSCU4829103 ($2,200 billed 38 days after return)

    const lateCntr = batch.containers.find((c) => c.row.containerNo === 'MSCU4829103')!
    expect(lateCntr.fmcDaysToInvoice).toBe(38)
    expect(lateCntr.fmcDaysOverdue).toBe(8)
    expect(lateCntr.fmcObligationEliminated).toBe(true)
    expect(lateCntr.fmcStatutoryWaiverMinor).toBe(220000)

    // MSCU7721095 incurred Demurrage only (0 detention days) -> clock anchors on gateOutFullDate (2026-05-29 -> 2026-06-18 = 20d)
    const timelyCntr = batch.containers.find((c) => c.row.containerNo === 'MSCU7721095')!
    expect(timelyCntr.fmcDaysToInvoice).toBe(20)
    expect(timelyCntr.fmcDaysOverdue).toBe(0)
    expect(timelyCntr.fmcObligationEliminated).toBe(false)

    // Bilingual text + XLSX workbook export include FMC § 541.7 statutory scan details
    const text = buildDDBatchDisputeText(batch, { templateName: 'USLAX 40HQ' }, 'bilingual')
    expect(text).toContain('46 CFR § 541.7')
    expect(text).toContain('USD 2,200.00')

    const xlsxBlob = await buildDDBatchDisputeWorkbook(batch, { templateName: 'USLAX 40HQ' })
    expect(xlsxBlob.size).toBeGreaterThan(4000)

    // React SSR render of DDBatchPanel & DDClaimPrintModal (batch mode) in zh & en
    for (const locale of ['zh', 'en'] as const) {
      const panelHtml = renderToStaticMarkup(
        <DDBatchPanel
          locale={locale}
          baseInput={baseInput}
          activeTemplateName="USLAX 40HQ"
          rows={DD_BATCH_DEMO_ROWS}
          selectedRowId={DD_BATCH_DEMO_ROWS[0]!.id}
          onChangeRows={NOOP}
          onSelectRow={NOOP}
          onLoadDemo={NOOP}
        />,
      )
      expect(panelHtml).toContain('541.5')
      expect(panelHtml).not.toMatch(BANNED_SLANG_RE)

      const printHtml = renderToStaticMarkup(
        <DDClaimPrintModal
          locale={locale}
          workMode="batch"
          input={baseInput}
          singleResult={null}
          batchSummary={batch}
          fmcReport={null}
          activeTemplateName="USLAX 40HQ"
          onClose={NOOP}
        />,
      )
      expect(printHtml).toContain('541.5')
      expect(printHtml).toContain('MSCU4829103')
      expect(printHtml).not.toMatch(BANNED_SLANG_RE)
    }
  })
})
