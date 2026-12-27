import type { BillingUnit, CurrencyCode } from '@/rules/types'
import type { BillLineItem, QuoteBaselineItem } from '@/domain/audit/types'

export type ImportSourceType = 'xlsx' | 'csv' | 'pdf'

export interface ParsedSheet {
  name: string
  rows: string[][]
  sourceType: ImportSourceType
}

export type ColumnRole =
  | 'ignore'
  | 'blNo'
  | 'rawName'
  | 'currency'
  | 'unitPrice'
  | 'quantity'
  | 'unit'
  | 'billedAmount'
  | 'usdAmount'
  | 'cnyAmount'
  | 'eurAmount'
  | 'billedFxRate'
  | 'billedSettlementAmount'
  | 'containerNo'

export interface ColumnMapping {
  /** Row index containing column headers; -1 if the table starts directly at row 0 without headers. */
  headerRowIndex: number
  /** Maps 0-based column index -> semantic role. */
  columns: Record<number, ColumnRole>
}

export interface SavedMappingPreset {
  id: string
  name: string
  mapping: ColumnMapping
  /** Normalized header-row token fingerprint for automatic zero-click forwarder preset recall. */
  headerFingerprint?: string[]
  updatedAt: string
}

export interface MappedRowPreview {
  sourceRowIndex: number
  canonicalId: string | null
  item: BillLineItem
  quoteItem: QuoteBaselineItem
}

export interface MappedSheetResult {
  rows: MappedRowPreview[]
  skippedRows: Array<{ rowIndex: number; reason: 'empty' | 'footer' | 'no_amount' | 'no_name' }>
  defaultCurrency: CurrencyCode
  defaultUnit: BillingUnit
}
