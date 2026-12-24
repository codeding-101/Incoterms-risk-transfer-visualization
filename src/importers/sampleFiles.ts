/**
 * Generates realistic local downloadable sample files (CSV & XLSX) so users can test
 * the real local file-parsing & column-mapping pipeline without hunting for a Debit Note.
 */

export const SAMPLE_DEBIT_NOTE_ROWS: string[][] = [
  ['PACIFIC LINK FREIGHT CO., LTD. — DEBIT NOTE', '', '', '', '', '', '', ''],
  ['B/L No: PLF-NGB260509', 'Vessel: COSCO HARMONY V.042E', '3x40HQ', '', '', '', '', ''],
  ['费用项目', '币种', '单价', '数量', '计费单位', '原币金额', '结算汇率', '折合人民币'],
  ['Ocean Freight All-In', 'USD', '2400', '3', 'per_container', '7200', '7.45', '53640'],
  ['LSS 低硫燃油附加费', 'USD', '120', '3', 'per_container', '360', '7.45', '2682'],
  ['THC 起运港码头操作费', 'CNY', '1150', '3', 'per_container', '3450', '1', '3450'],
  ['DOC 文件费', 'CNY', '550', '3', 'per_container', '1650', '1', '1650'],
  ['AMS 申报费', 'USD', '35', '3', 'per_container', '105', '7.45', '782.25'],
  ['PSS 旺季附加费', 'USD', '250', '3', 'per_container', '750', '7.45', '5587.50'],
  ['合计 Total', '', '', '', '', '', '', '67791.75'],
]

export function buildSampleCsvBlob(): Blob {
  const csv = SAMPLE_DEBIT_NOTE_ROWS.map((row) =>
    row.map((cell) => (cell.includes(',') ? `"${cell.replaceAll('"', '""')}"` : cell)).join(','),
  ).join('\r\n')
  return new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
}

export async function buildSampleXlsxBlob(): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Debit Note')

  for (const row of SAMPLE_DEBIT_NOTE_ROWS) {
    ws.addRow(row)
  }

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export function triggerLocalDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
