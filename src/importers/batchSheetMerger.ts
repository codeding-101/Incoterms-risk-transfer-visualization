import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import type { ShipmentContext } from '@/domain/audit/types'
import { findMatchingPreset } from '@/storage/mappingPresets'
import { applyColumnMapping, detectColumnMapping } from './columnMapper'
import {
  extractDebitNoteMetadata,
  type ExtractedDebitNoteMetadata,
} from './debitNoteMetadata'
import type {
  ColumnMapping,
  MappedRowPreview,
  ParsedSheet,
  SavedMappingPreset,
} from './tabularTypes'

export interface MergedSheetSummary {
  sheetName: string
  extractedCount: number
  skippedCount: number
  autoMatchedPresetName?: string
  detectedBlNo?: string
}

export interface MergedBatchImportResult {
  rows: MappedRowPreview[]
  skippedCount: number
  perSheetSummaries: MergedSheetSummary[]
  mergedMetadata: ExtractedDebitNoteMetadata | null
  autoMatchedPresetNames: string[]
}

/**
 * Deterministically maps and merges multiple worksheets (from a multi-tab `.xlsx` workbook
 * or multiple dropped files in Monthly SOA mode) using saved forwarder header-fingerprint presets
 * with automatic per-sheet B/L header extraction and fill-in.
 */
export function mergeMappedSheets(
  sheets: ParsedSheet[],
  options: {
    shipment?: Partial<ShipmentContext>
    rulesPack?: RulesPack
    presets?: SavedMappingPreset[]
    target: 'bill' | 'quote' | 'soa'
    /** Optional per-sheet explicit ColumnMapping override (keyed by sheet index). */
    mappingOverrides?: Record<number, ColumnMapping>
    /** Optional per-sheet fallback B/L label (e.g. stripped source filename). */
    fallbackBlLabels?: string[]
  },
): MergedBatchImportResult {
  const rulesPack = options.rulesPack ?? DEFAULT_RULES_PACK
  const presets = options.presets ?? []
  const allRows: MappedRowPreview[] = []
  const perSheetSummaries: MergedSheetSummary[] = []
  const autoMatchedSet = new Set<string>()
  let totalSkipped = 0
  let firstMeta: ExtractedDebitNoteMetadata | null = null

  sheets.forEach((sheet, idx) => {
    let mapping: ColumnMapping
    let matchedPresetName: string | undefined

    if (options.mappingOverrides?.[idx]) {
      mapping = options.mappingOverrides[idx]!
    } else {
      const autoPreset = findMatchingPreset(sheet, presets)
      if (autoPreset) {
        mapping = {
          headerRowIndex: autoPreset.matchedHeaderRowIndex,
          columns: { ...autoPreset.preset.mapping.columns },
        }
        matchedPresetName = autoPreset.preset.name
        autoMatchedSet.add(autoPreset.preset.name)
      } else {
        mapping = detectColumnMapping(sheet)
      }
    }

    const meta = extractDebitNoteMetadata(sheet, mapping.headerRowIndex)
    if (!firstMeta && meta.detectedCount > 0) {
      firstMeta = meta
    }

    const mapped = applyColumnMapping(sheet, mapping, {
      shipment: options.shipment,
      rulesPack,
    })

    const fallbackBl =
      meta.shipmentRef ||
      options.fallbackBlLabels?.[idx]?.replace(/\.[^.]+$/, '') ||
      sheet.name

    for (const row of mapped.rows) {
      const needsBlTag = options.target === 'soa' && !(row.item.blNo ?? '').trim()
      allRows.push({
        ...row,
        item: needsBlTag ? { ...row.item, blNo: fallbackBl } : row.item,
      })
    }

    totalSkipped += mapped.skippedRows.length
    perSheetSummaries.push({
      sheetName: sheet.name,
      extractedCount: mapped.rows.length,
      skippedCount: mapped.skippedRows.length,
      autoMatchedPresetName: matchedPresetName,
      detectedBlNo: meta.shipmentRef,
    })
  })

  return {
    rows: allRows,
    skippedCount: totalSkipped,
    perSheetSummaries,
    mergedMetadata: firstMeta,
    autoMatchedPresetNames: Array.from(autoMatchedSet),
  }
}
