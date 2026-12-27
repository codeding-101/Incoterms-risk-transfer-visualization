import type { CurrencyCode, IncotermCode } from '@/rules/types'
import type { PackingListSummary } from '@/domain/audit/threeWayReconciler'
import { validateIsoContainerNo } from '@/domain/primitives/isoContainer'
import { parseCsvBuffer } from './csvImporter'
import { parseXlsxBuffer } from './excelImporter'
import type { ParsedSheet } from './tabularTypes'

const ISO_CNTR_GLOBAL_RE = /\b([A-Z]{4})[\s-]?(\d{7})\b/g
const INCOTERM_RE = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i
const TOTAL_ROW_RE = /^\s*(TOTAL|SUB[\s-]?TOTAL|GRAND\s*TOTAL|合计|总计|小计)\b/i

function parsePositiveNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const cleaned = raw
    .replace(/[,，\s]/g, '')
    .replace(/(?:KGS?|CBM|M3|CTNS?|PCS|PKGS?|USD|EUR|CNY|RMB|¥|\$|€)/gi, '')
  const num = Number(cleaned)
  return Number.isFinite(num) && num > 0 ? num : null
}

function detectCurrencyHint(text: string): CurrencyCode | undefined {
  if (/\bUSD\b|\$/i.test(text)) return 'USD'
  if (/\bEUR\b|€/i.test(text)) return 'EUR'
  if (/\bGBP\b|£/i.test(text)) return 'GBP'
  if (/\b(?:CNY|RMB)\b|¥|人民币/i.test(text)) return 'CNY'
  return undefined
}

function extractIsoContainersFromText(text: string): string[] {
  const found: string[] = []
  const upper = text.toUpperCase()
  for (const m of upper.matchAll(ISO_CNTR_GLOBAL_RE)) {
    const candidate = `${m[1]}${m[2]}`
    const check = validateIsoContainerNo(candidate)
    if (check.formatValid) {
      found.push(check.normalized)
    }
  }
  return found
}

interface DetectedPackingCols {
  headerRowIdx: number
  cartonsCol: number
  gwCol: number
  cbmCol: number
  cntrCol: number
  valueCol: number
}

function detectPackingColumns(rows: string[][]): DetectedPackingCols | null {
  const limit = Math.min(rows.length, 25)
  let best: (DetectedPackingCols & { score: number }) | null = null

  for (let r = 0; r < limit; r++) {
    const row = rows[r] ?? []
    let cartonsCol = -1
    let gwCol = -1
    let cbmCol = -1
    let cntrCol = -1
    let valueCol = -1
    let score = 0

    row.forEach((cell, c) => {
      const t = cell.trim()
      if (!t) return
      if (cartonsCol === -1 && /(?:CTNS?|CARTONS?|PKGS?|PACKAGES?|QTY|件数|箱数|包装数)/i.test(t)) {
        cartonsCol = c
        score += 2
      } else if (gwCol === -1 && /(?:G\.?W\.?|GROSS\s*(?:WT|WEIGHT)|毛重)/i.test(t)) {
        gwCol = c
        score += 3
      } else if (cbmCol === -1 && /(?:CBM|MEAS(?:UREMENT)?|VOL(?:UME)?|M3|体积|方数)/i.test(t)) {
        cbmCol = c
        score += 3
      } else if (cntrCol === -1 && /(?:CONTAINER|CNTR|箱号|柜号|集装箱号)/i.test(t)) {
        cntrCol = c
        score += 3
      } else if (valueCol === -1 && /(?:AMOUNT|TOTAL\s*VALUE|FOB\s*VALUE|CIF\s*VALUE|货值|总金额|金额)/i.test(t)) {
        valueCol = c
        score += 1
      }
    })

    if (score >= 4 && (!best || score > best.score)) {
      best = { headerRowIdx: r, cartonsCol, gwCol, cbmCol, cntrCol, valueCol, score }
    }
  }

  return best
}

/**
 * Pure deterministic Packing List / Commercial Invoice parser across ParsedSheet[].
 * Extracts total cartons, gross weight (KG), volume (CBM), cargo value, Incoterm, B/L or Invoice ref,
 * and ISO 6346 container numbers without double-counting Total rows.
 */
export function parsePackingListFromSheets(
  sheets: ParsedSheet[],
  sourceFileName: string,
): PackingListSummary {
  const containerSet = new Set<string>()
  let invoiceOrBlRef: string | undefined
  let incoterm: IncotermCode | undefined
  let cargoCurrency: CurrencyCode | undefined
  let totalCartons = 0
  let totalGwKg = 0
  let totalCbm = 0
  let totalValue = 0
  let explicitTotalCartons: number | undefined
  let explicitTotalGw: number | undefined
  let explicitTotalCbm: number | undefined
  let explicitTotalValue: number | undefined
  let explicitCntrCount: number | undefined
  let lineCount = 0

  for (const sheet of sheets) {
    const rows = sheet.rows

    // 1. Scan all rows for ISO 6346 container numbers and top metadata
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] ?? []
      const joined = row.join(' ')
      for (const cntr of extractIsoContainersFromText(joined)) {
        containerSet.add(cntr)
      }

      if (r < 20) {
        if (!invoiceOrBlRef) {
          const refMatch = joined.match(
            /(?:INVOICE\s*(?:NO\.?|#)|B\/?L\s*(?:NO\.?|#)|PACKING\s*LIST\s*NO\.?|发票号|提单号)\s*[:：]?\s*([A-Z0-9][A-Z0-9-]{4,24})/i,
          )
          if (refMatch?.[1]) invoiceOrBlRef = refMatch[1].trim().toUpperCase()
        }
        if (!incoterm) {
          const termMatch = joined.match(
            /(?:TRADE\s*TERM|INCOTERM|TERMS?|贸易术语|成交方式)\s*[:：]?\s*(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/i,
          ) ?? joined.match(INCOTERM_RE)
          if (termMatch?.[1]) incoterm = termMatch[1].toUpperCase() as IncotermCode
        }
        if (!cargoCurrency) {
          cargoCurrency = detectCurrencyHint(joined)
        }
        if (explicitCntrCount === undefined) {
          const cntrQtyMatch = joined.match(/(\d+)\s*[×xX*]\s*(?:20|40)(?:GP|HQ|HC|RF|OT)/i)
          if (cntrQtyMatch?.[1]) {
            const n = Number(cntrQtyMatch[1])
            if (n > 0 && n <= 100) explicitCntrCount = n
          }
        }
      }
    }

    // 2. Parse itemized columns cleanly
    const cols = detectPackingColumns(rows)
    if (!cols) continue

    for (let r = cols.headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r] ?? []
      const nonEmpty = row.some((c) => c.trim().length > 0)
      if (!nonEmpty) continue

      const rowLead = row.slice(0, 3).join(' ').trim()
      const isTotalRow = TOTAL_ROW_RE.test(rowLead)

      const ctns = cols.cartonsCol >= 0 ? parsePositiveNumber(row[cols.cartonsCol]) : null
      const gw = cols.gwCol >= 0 ? parsePositiveNumber(row[cols.gwCol]) : null
      const cbm = cols.cbmCol >= 0 ? parsePositiveNumber(row[cols.cbmCol]) : null
      const val = cols.valueCol >= 0 ? parsePositiveNumber(row[cols.valueCol]) : null

      if (isTotalRow) {
        if (ctns !== null) explicitTotalCartons = ctns
        if (gw !== null) explicitTotalGw = gw
        if (cbm !== null) explicitTotalCbm = cbm
        if (val !== null) explicitTotalValue = val
        continue
      }

      if (ctns === null && gw === null && cbm === null && val === null) continue
      lineCount += 1
      if (ctns !== null) totalCartons += ctns
      if (gw !== null) totalGwKg += gw
      if (cbm !== null) totalCbm += cbm
      if (val !== null) totalValue += val
    }
  }

  const finalCartons = totalCartons > 0 ? Math.round(totalCartons) : explicitTotalCartons
  const finalGw = totalGwKg > 0 ? Number(totalGwKg.toFixed(2)) : explicitTotalGw
  const finalCbm = totalCbm > 0 ? Number(totalCbm.toFixed(3)) : explicitTotalCbm
  const finalValue = totalValue > 0 ? Number(totalValue.toFixed(2)) : explicitTotalValue
  const containerNos = Array.from(containerSet)

  return {
    sourceFileName,
    invoiceOrBlRef,
    incoterm,
    totalCartons: finalCartons,
    totalGrossWeightKg: finalGw,
    totalVolumeCbm: finalCbm,
    cargoValueMajor: finalValue,
    cargoCurrency,
    containerNos,
    containerCount:
      containerNos.length > 0 ? containerNos.length : explicitCntrCount,
    lineCount,
  }
}

/**
 * Parses a local `.xlsx`, `.csv`, or `.tsv` Packing List / Commercial Invoice 100% locally.
 */
export async function parseLocalPackingListFile(file: File): Promise<PackingListSummary> {
  const lower = file.name.toLowerCase()
  const buf = await file.arrayBuffer()
  let sheets: ParsedSheet[]
  if (lower.endsWith('.xlsx')) {
    sheets = await parseXlsxBuffer(buf)
  } else if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    sheets = await parseCsvBuffer(buf, file.name)
  } else {
    throw new Error('Unsupported Packing List format (please use .xlsx, .csv, or .tsv)')
  }
  return parsePackingListFromSheets(sheets, file.name)
}

/**
 * Generates a realistic downloadable sample Packing List `.xlsx` (2x40HQ, ISO 6346 containers,
 * verified CBM & Gross Weight) for testing Three-Way Reconciliation locally.
 */
export async function buildSamplePackingListXlsxBlob(): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  wb.creator = 'FreightLint Sample Packing List'
  const ws = wb.addWorksheet('Packing List')

  ws.addRow(['COMMERCIAL INVOICE & PACKING LIST'])
  ws.addRow(['Invoice No: INV-2026-0509', 'Trade Term: CIF', 'Equipment: 2x40HQ', 'Currency: USD'])
  ws.addRow([])
  ws.addRow([
    'Item / SKU',
    'Description',
    'Container No.',
    'Cartons (CTNS)',
    'Gross Weight (KG)',
    'Volume (CBM)',
    'FOB Amount (USD)',
  ])
  ws.addRow(['SKU-101', 'Precision Valve Assemblies', 'MSCU1234565', 320, 12800, 56.4, 148000])
  ws.addRow(['SKU-204', 'Industrial Control Panels', 'TCLU7654326', 240, 11400, 58.2, 192000])
  ws.addRow(['TOTAL', '', '', 560, 24200, 114.6, 340000])

  ws.getRow(4).font = { bold: true }
  ws.getRow(7).font = { bold: true }
  ws.columns.forEach((c) => {
    c.width = 22
  })

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
