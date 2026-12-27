import type { DDContainerRowInput } from '@/domain/dd/ddBatchCalculator'
import { addDays, parseIsoDate } from '@/domain/primitives/isoDate'
import { parseFreightFile } from './fileImporter'

type DDColumnKey =
  | 'containerNo'
  | 'blNo'
  | 'containerSize'
  | 'dischargeDate'
  | 'availableDate'
  | 'gateOutFullDate'
  | 'emptyReturnDate'
  | 'invoiceIssueDate'
  | 'billedAmount'
  | 'note'

const HEADER_RULES: Array<{ key: DDColumnKey; patterns: RegExp[] }> = [
  {
    key: 'containerNo',
    patterns: [/^(container|cntr|eqp|equipment|unit)\s*(no|num|#|id)?/i, /箱号|柜号|集装箱号/],
  },
  {
    key: 'blNo',
    patterns: [/^(m?b\/?l|bill\s*of\s*lading|job)\s*(no|num|#)?/i, /提单号|主单号/],
  },
  {
    key: 'containerSize',
    patterns: [/^(size|type|cntr\s*type|iso|equipment\s*type)/i, /柜型|箱型/],
  },
  {
    key: 'dischargeDate',
    patterns: [/discharge|ata|vessel\s*arr|arrival\s*date|port\s*arr/i, /卸船|到港|抵港/],
  },
  {
    key: 'availableDate',
    patterns: [/avail|fmc|release\s*date|ready/i, /放行|可提|可用/],
  },
  {
    key: 'gateOutFullDate',
    patterns: [/gate[\s-]*out|pick[\s-]*up|out[\s-]*gate|full\s*out/i, /提重|提柜|出闸|提箱/],
  },
  {
    key: 'emptyReturnDate',
    patterns: [/empty\s*return|mty\s*return|gate[\s-]*in|in[\s-]*gate|return\s*date/i, /还空|还箱|空箱回/],
  },
  {
    key: 'invoiceIssueDate',
    patterns: [/invoice\s*date|issue\s*date|billed\s*date|inv\s*date/i, /开票日|账单日|签发日/],
  },
  {
    key: 'billedAmount',
    patterns: [/billed|invoiced|amount|total|charge|d&d|demurrage|detention|fee/i, /金额|实收|账单|滞港|滞箱|应付/],
  },
  {
    key: 'note',
    patterns: [/note|remark|comment|reason/i, /备注|说明/],
  },
]

const ISO_CNTR_RE = /\b([A-Z]{4}\d{6,7})\b/

/**
 * Normalizes common carrier invoice date formats (ISO, YYYY/M/D, MM/DD/YYYY, YYYYMMDD, or Excel serial)
 * strictly into DST-immune YYYY-MM-DD strings.
 */
export function normalizeCarrierDate(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null

  // ISO or slash/dot YYYY-M-D
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/)
  if (ymd) {
    const candidate = `${ymd[1]}-${ymd[2]!.padStart(2, '0')}-${ymd[3]!.padStart(2, '0')}`
    try {
      parseIsoDate(candidate)
      return candidate
    } catch {
      return null
    }
  }

  // Compact YYYYMMDD
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (compact) {
    const candidate = `${compact[1]}-${compact[2]}-${compact[3]}`
    try {
      parseIsoDate(candidate)
      return candidate
    } catch {
      return null
    }
  }

  // US MM/DD/YYYY (common in USLAX/USNYC/USSAV carrier portals)
  const mdy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (mdy) {
    const m = Number(mdy[1])
    const d = Number(mdy[2])
    const y = mdy[3]!
    // If first part > 12, treat as DD/MM/YYYY (EU/UK/AU portals)
    const month = m > 12 ? d : m
    const day = m > 12 ? m : d
    const candidate = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    try {
      parseIsoDate(candidate)
      return candidate
    } catch {
      return null
    }
  }

  // Excel serial number (e.g. 46163 -> 2026-05-21; Excel epoch 1899-12-30)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s))
    if (serial >= 35000 && serial <= 60000) {
      return addDays('1899-12-30', serial)
    }
  }

  return null
}

function parseAmountNumber(raw: string): number {
  const cleaned = raw.replace(/[,$\s€£¥A-Za-z]/g, '')
  const num = Number(cleaned)
  return Number.isFinite(num) && num >= 0 ? num : 0
}

function parseSizeTag(raw: string | undefined): DDContainerRowInput['containerSize'] {
  if (!raw) return undefined
  const upper = raw.toUpperCase()
  if (upper.includes('20')) return '20GP'
  if (upper.includes('40HC') || upper.includes('40HQ') || upper.includes('45')) return '40HQ'
  if (upper.includes('40')) return '40GP'
  return undefined
}

/**
 * Parses a 2D table of strings (from Excel, CSV, or pasted TSV) into multi-container D&D rows.
 */
export function parseDDBatchRowsFromTable(rows: string[][]): DDContainerRowInput[] {
  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim().length > 0))
  if (nonEmpty.length === 0) return []

  // Try to detect a header row in the first 5 lines
  let headerRowIdx = -1
  let colMap: Partial<Record<DDColumnKey, number>> = {}

  for (let i = 0; i < Math.min(5, nonEmpty.length); i++) {
    const row = nonEmpty[i]!
    const candidate: Partial<Record<DDColumnKey, number>> = {}
    row.forEach((cell, colIdx) => {
      const text = cell.trim()
      if (!text) return
      for (const rule of HEADER_RULES) {
        if (candidate[rule.key] !== undefined) continue
        if (rule.patterns.some((p) => p.test(text))) {
          candidate[rule.key] = colIdx
          break
        }
      }
    })
    const matchedDates = [
      candidate.dischargeDate,
      candidate.gateOutFullDate,
      candidate.emptyReturnDate,
    ].filter((x) => x !== undefined).length
    if (matchedDates >= 2 || (candidate.containerNo !== undefined && matchedDates >= 1)) {
      headerRowIdx = i
      colMap = candidate
      break
    }
  }

  const results: DDContainerRowInput[] = []
  const startIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 0

  for (let r = startIdx; r < nonEmpty.length; r++) {
    const cells = nonEmpty[r]!.map((c) => c.trim())
    const joined = cells.join(' ')
    if (/^(total|合计|总计|小计)/i.test(cells[0] ?? '')) continue

    if (headerRowIdx >= 0) {
      const discharge =
        colMap.dischargeDate !== undefined ? normalizeCarrierDate(cells[colMap.dischargeDate] ?? '') : null
      const avail =
        colMap.availableDate !== undefined ? normalizeCarrierDate(cells[colMap.availableDate] ?? '') : null
      const gateOut =
        colMap.gateOutFullDate !== undefined ? normalizeCarrierDate(cells[colMap.gateOutFullDate] ?? '') : null
      const emptyRet =
        colMap.emptyReturnDate !== undefined ? normalizeCarrierDate(cells[colMap.emptyReturnDate] ?? '') : null
      const invIssue =
        colMap.invoiceIssueDate !== undefined
          ? normalizeCarrierDate(cells[colMap.invoiceIssueDate] ?? '')
          : null

      if (!discharge || !gateOut || !emptyRet) continue

      const cntrNo =
        (colMap.containerNo !== undefined ? cells[colMap.containerNo] : undefined) ||
        joined.match(ISO_CNTR_RE)?.[1] ||
        `CNTR-${String(results.length + 1).padStart(2, '0')}`

      const billed =
        colMap.billedAmount !== undefined ? parseAmountNumber(cells[colMap.billedAmount] ?? '') : 0

      results.push({
        id: `ddb-${Date.now()}-${r}`,
        containerNo: cntrNo.toUpperCase(),
        blNo: colMap.blNo !== undefined ? cells[colMap.blNo] || undefined : undefined,
        containerSize: parseSizeTag(
          colMap.containerSize !== undefined ? cells[colMap.containerSize] : undefined,
        ),
        dischargeDate: discharge,
        availableDate: avail ?? undefined,
        gateOutFullDate: gateOut,
        emptyReturnDate: emptyRet,
        invoiceIssueDate: invIssue ?? undefined,
        billedAmount: billed,
        note: colMap.note !== undefined ? cells[colMap.note] || undefined : undefined,
      })
    } else {
      // Headerless heuristic: extract container no + 3 or 4 dates + trailing amount
      const dates: string[] = []
      let amount = 0
      for (const cell of cells) {
        const d = normalizeCarrierDate(cell)
        if (d) {
          dates.push(d)
        } else if (/^[\s$€£¥,]*\d[\d,]*(?:\.\d+)?$/.test(cell.replace(/^(USD|EUR|GBP|CNY)\s*/i, ''))) {
          const parsed = parseAmountNumber(cell)
          if (parsed > 0) amount = parsed
        }
      }
      if (dates.length < 3) continue
      const cntrNo =
        joined.match(ISO_CNTR_RE)?.[1] ?? `CNTR-${String(results.length + 1).padStart(2, '0')}`

      const [dischargeDate, second, third, fourth] = dates
      const hasAvail = dates.length >= 4
      results.push({
        id: `ddb-${Date.now()}-${r}`,
        containerNo: cntrNo.toUpperCase(),
        dischargeDate: dischargeDate!,
        availableDate: hasAvail ? second : undefined,
        gateOutFullDate: hasAvail ? third! : second!,
        emptyReturnDate: hasAvail ? fourth! : third!,
        billedAmount: amount,
      })
    }
  }

  return results
}

/**
 * Parses pasted TSV / CSV / space-delimited multi-container D&D statements directly in the browser.
 */
export function parseDDBatchText(rawText: string): DDContainerRowInput[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return []

  const table = lines.map((line) => {
    if (line.includes('\t')) return line.split('\t')
    if (line.includes(',')) return line.split(',')
    return line.split(/\s{2,}|\s*\|\s*|\s+/)
  })

  return parseDDBatchRowsFromTable(table)
}

/**
 * Reads an uploaded carrier D&D Excel (.xlsx) or CSV file locally and extracts multi-container D&D rows.
 */
export async function parseDDBatchFile(file: File): Promise<DDContainerRowInput[]> {
  const sheets = await parseFreightFile(file)
  for (const sheet of sheets) {
    const parsed = parseDDBatchRowsFromTable(sheet.rows)
    if (parsed.length > 0) return parsed
  }
  return []
}
