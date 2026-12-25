import type { ParsedSheet } from './tabularTypes'

export function stringifyExcelCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) return value.toISOString().slice(0, 10)

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    // Formula cell: { formula, result }
    if ('result' in obj && obj.result !== undefined) {
      return stringifyExcelCell(obj.result)
    }
    // Rich text cell: { richText: [{ text }] }
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text ?? '') : ''))
        .join('')
        .trim()
    }
    // Hyperlink cell: { text, hyperlink }
    if ('text' in obj) {
      return stringifyExcelCell(obj.text)
    }
    // Error cell: { error: '#DIV/0!' }
    if ('error' in obj) {
      return ''
    }
  }

  return String(value).trim()
}

export async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)

  const sheets: ParsedSheet[] = []

  workbook.eachSheet((worksheet) => {
    const rows: string[][] = []
    const maxCols = Math.max(worksheet.columnCount, 1)

    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = []
      for (let c = 1; c <= maxCols; c++) {
        const cell = row.getCell(c)
        cells.push(stringifyExcelCell(cell.value))
      }
      // Trim trailing empty cells per row
      while (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop()
      }
      if (cells.length > 0) {
        rows.push(cells)
      }
    })

    if (rows.length > 0) {
      sheets.push({
        name: worksheet.name || `Sheet ${sheets.length + 1}`,
        rows,
        sourceType: 'xlsx',
      })
    }
  })

  return sheets
}
