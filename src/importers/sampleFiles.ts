import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { DD_BATCH_DEMO_ROWS } from '@/demos/ddBatchDemo'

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

export const SAMPLE_DUAL_CURRENCY_ROWS: string[][] = [
  ['中外运华东国际货运有限公司 — 费用确认单 (Dual-Currency Debit Note)', '', '', '', '', '', ''],
  ['提单号: COSU639199881', '起运港: CNNGB', '柜型: 2x40HQ', '条款: CIF', '', '', ''],
  ['费用名称', '数量', '计费单位', 'USD金额', 'RMB金额', '汇率', '折合人民币'],
  ['Ocean Freight All-In', '2', 'CNTR', '4800', '0', '7.45', '35760'],
  ['LSS 低硫燃油费', '2', 'CNTR', '240', '', '7.45', '1788'],
  ['THC 起运港码头费', '2', 'CNTR', '0', '2300', '1', '2300'],
  ['THC 冲红减免', '1', 'CNTR', '', '(1150)', '1', '(1150)'],
  ['THC 修正重开', '1', 'CNTR', '', '1150', '1', '1150'],
  ['DOC 文件费', '2', 'CNTR', '', '1100', '1', '1100'],
  ['EU ETS 碳排放附加费', '2', 'CNTR', '160', '', '7.45', '1192'],
  ['USD合计', '', '', '5200', '', '', ''],
  ['RMB合计', '', '', '', '3400', '', ''],
  ['折合人民币合计', '', '', '', '', '', '42140'],
]

export function buildSampleCsvBlob(): Blob {
  const csv = SAMPLE_DEBIT_NOTE_ROWS.map((row) =>
    row.map((cell) => (cell.includes(',') ? `"${cell.replaceAll('"', '""')}"` : cell)).join(','),
  ).join('\r\n')
  return new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
}

export async function buildSampleXlsxBlob(): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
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

export async function buildSampleDualCurrencyXlsxBlob(): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Dual-CCY Debit Note')

  for (const row of SAMPLE_DUAL_CURRENCY_ROWS) {
    ws.addRow(row)
  }
  ws.getRow(3).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  ws.getRow(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF09090B' } }
  ws.columns.forEach((c) => {
    c.width = 16
  })
  ws.getColumn(1).width = 28

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export async function buildSampleSoaXlsxBlob(): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Monthly SOA')

  const header = ws.addRow([
    '提单号 B/L No',
    '费用项目 Charge Name',
    '币种 CCY',
    '单价 Unit Price',
    '数量 Qty',
    '计费单位 Unit',
    '原币金额 Billed',
    '结算汇率 FX',
  ])
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const item of MONTHLY_SOA_DEMO.billItems) {
    ws.addRow([
      item.blNo ?? '',
      item.rawName,
      item.currency,
      item.unitPrice,
      item.quantity,
      item.unit,
      item.billedAmount,
      item.billedFxRate ?? 1,
    ])
  }
  ws.columns.forEach((c) => {
    c.width = 18
  })
  ws.getColumn(2).width = 28

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export async function buildSampleDDBatchXlsxBlob(): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Carrier DD Invoice')

  const header = ws.addRow([
    'Container No',
    'B/L No',
    'Size',
    'Discharge Date',
    'Available Date (FMC)',
    'Gate-Out Full',
    'Empty Return',
    'Billed Amount (USD)',
    'Note',
  ])
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const row of DD_BATCH_DEMO_ROWS) {
    ws.addRow([
      row.containerNo,
      row.blNo ?? '',
      row.containerSize ?? '40HQ',
      row.dischargeDate,
      row.availableDate ?? '',
      row.gateOutFullDate,
      row.emptyReturnDate,
      row.billedAmount,
      row.note ?? '',
    ])
  }
  ws.columns.forEach((c) => {
    c.width = 17
  })
  ws.getColumn(9).width = 34

  const buffer = await wb.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

export async function downloadSampleSoaXlsx(): Promise<void> {
  const blob = await buildSampleSoaXlsxBlob()
  triggerLocalDownload(blob, 'FreightLint-Sample-Monthly-SOA.xlsx')
}

export async function downloadSampleDDBatchXlsx(): Promise<void> {
  const blob = await buildSampleDDBatchXlsxBlob()
  triggerLocalDownload(blob, 'FreightLint-Sample-DD-MultiContainer.xlsx')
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
