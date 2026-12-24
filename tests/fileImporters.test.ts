import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { decodeCsvBytes, parseCsvBuffer } from '@/importers/csvImporter'
import { parseXlsxBuffer, stringifyExcelCell } from '@/importers/excelImporter'
import { clusterPdfTextItems, parsePdfBuffer, type PdfTextItem } from '@/importers/pdfImporter'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { FileImportError, parseFreightFile } from '@/importers/fileImporter'
import { SAMPLE_DEBIT_NOTE_ROWS } from '@/importers/sampleFiles'
import { runFreightAudit } from '@/domain/audit/auditPipeline'

/**
 * Generates a minimal valid single-page binary PDF with real text operators
 * so we can exercise pdfjs-dist end-to-end without external binary fixtures.
 */
function createMinimalTextPdfBuffer(lines: Array<{ text: string; x: number; y: number }>): ArrayBuffer {
  const ops = lines
    .map(
      ({ text, x, y }) =>
        `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`,
    )
    .join('\n')

  const objects: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${ops.length} >> stream\n${ops}\nendstream endobj`,
  ]

  let body = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(body.length)
    body += `${obj}\n`
  }

  const xrefOffset = body.length
  body += `xref\n0 ${objects.length + 1}\n`
  body += '0000000000 65535 f \n'
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`

  const bytes = new Uint8Array(body.length)
  for (let i = 0; i < body.length; i++) {
    bytes[i] = body.charCodeAt(i)
  }
  return bytes.buffer
}

describe('Local Excel (.xlsx), CSV (UTF-8/GBK), and PDF file importers', () => {
  it('parses a multi-sheet .xlsx Debit Note with letterhead, formula cells, and footer into FreightAudit', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Debit Note')

    ws.addRow(['PACIFIC LINK FREIGHT — DEBIT NOTE'])
    ws.addRow(['B/L: PLF-001', '3x40HQ'])
    ws.addRow(['费用项目', '币种', '单价', '数量', '计费单位', '原币金额', '结算汇率', '折合人民币'])
    ws.addRow(['Ocean Freight All-In', 'USD', 2400, 3, 'per_container', { formula: 'C4*D4', result: 7200 }, 7.45, 53640])
    ws.addRow([{ richText: [{ text: 'DOC ' }, { text: '文件费' }] }, 'CNY', 550, 3, 'per_container', 1650, 1, 1650])
    ws.addRow(['LSS 低硫油费', 'USD', 120, 3, 'per_container', 360, 7.45, 2682])
    ws.addRow(['合计 Total', '', '', '', '', '', '', 57972])

    const ws2 = wb.addWorksheet('Notes')
    ws2.addRow(['Bank Account', 'ICBC 6222...'])

    const rawBuffer = await wb.xlsx.writeBuffer()
    const bytes = new Uint8Array(rawBuffer)
    const sheets = await parseXlsxBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))

    expect(sheets).toHaveLength(2)
    expect(sheets[0]?.name).toBe('Debit Note')

    const mapping = detectColumnMapping(sheets[0]!)
    expect(mapping.headerRowIndex).toBe(2) // Skipped 2 letterhead rows!
    expect(mapping.columns[0]).toBe('rawName')
    expect(mapping.columns[1]).toBe('currency')
    expect(mapping.columns[2]).toBe('unitPrice')
    expect(mapping.columns[3]).toBe('quantity')
    expect(mapping.columns[5]).toBe('billedAmount')
    expect(mapping.columns[6]).toBe('billedFxRate')
    expect(mapping.columns[7]).toBe('billedSettlementAmount')

    const mapped = applyColumnMapping(sheets[0]!, mapping, {
      shipment: { transportMode: 'FCL', containerCount: 3, blCount: 1, settlementCurrency: 'CNY' },
    })

    expect(mapped.rows).toHaveLength(3)
    expect(mapped.skippedRows.some((s) => s.reason === 'footer')).toBe(true)
    expect(mapped.rows[0]?.item.billedAmount).toBe(7200)
    expect(mapped.rows[1]?.item.rawName).toBe('DOC 文件费')

    // End-to-end into Phase 1 Audit Engine!
    const report = runFreightAudit({
      shipment: {
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 3,
        blCount: 1,
        originPortCode: 'CNNGB',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
      },
      billItems: mapped.rows.map((r) => r.item),
    })

    expect(report.findings.some((f) => f.category === 'fx')).toBe(true)
    expect(report.findings.some((f) => f.category === 'duplicate')).toBe(true)
    expect(report.findings.some((f) => f.category === 'unit')).toBe(true)
  })

  it('unwraps ExcelJS hyperlink, date, boolean, and error cells cleanly', () => {
    expect(stringifyExcelCell({ text: 'THC', hyperlink: 'https://example.com' })).toBe('THC')
    expect(stringifyExcelCell(new Date('2026-05-21T00:00:00Z'))).toBe('2026-05-21')
    expect(stringifyExcelCell({ error: '#DIV/0!' })).toBe('')
    expect(stringifyExcelCell(true)).toBe('TRUE')
  })

  it('parses UTF-8 BOM CSV and automatically decodes Windows GBK/GB18030 Chinese bytes', async () => {
    // 1. UTF-8 with BOM
    const csvText = SAMPLE_DEBIT_NOTE_ROWS.map((r) => r.join(',')).join('\r\n')
    const utf8Bytes = new TextEncoder().encode('\uFEFF' + csvText)
    const sheets = await parseCsvBuffer(utf8Bytes.buffer, 'debit.csv')
    expect(sheets).toHaveLength(1)

    const mapping = detectColumnMapping(sheets[0]!)
    const mapped = applyColumnMapping(sheets[0]!, mapping, {
      shipment: { transportMode: 'FCL', containerCount: 3, blCount: 1, settlementCurrency: 'CNY' },
    })
    expect(mapped.rows).toHaveLength(6)

    // 2. GBK encoded Chinese bytes for "费用,金额\n文件费,500"
    // GBK bytes: 费=B7D1 用=D3C3 进/文=CEC4 件=BCFE 费=B7D1
    const gbkBytes = new Uint8Array([
      0xb7, 0xd1, 0xd3, 0xc3, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a,
      0xce, 0xc4, 0xbc, 0xfe, 0xb7, 0xd1, 0x2c, 0x35, 0x30, 0x30,
    ])
    const decoded = decodeCsvBytes(gbkBytes.buffer)
    expect(decoded).toContain('费用,金额')
    expect(decoded).toContain('文件费,500')
  })

  it('handles headerless CSV tables using fallback column heuristics', () => {
    const sheet = {
      name: 'raw',
      sourceType: 'csv' as const,
      rows: [
        ['THC', 'CNY', '1150', '3', '3450'],
        ['DOC', 'CNY', '500', '1', '500'],
      ],
    }
    const mapping = detectColumnMapping(sheet)
    expect(mapping.headerRowIndex).toBe(-1)
    const mapped = applyColumnMapping(sheet, mapping)
    expect(mapped.rows).toHaveLength(2)
    expect(mapped.rows[0]?.item.billedAmount).toBe(3450)
  })

  it('reconstructs PDF coordinate tables accurately including missing middle columns', () => {
    const items: PdfTextItem[] = [
      // Letterhead
      { str: 'ACME FREIGHT DEBIT NOTE', x: 40, y: 740, width: 150 },
      // Header row y=700
      { str: 'Charge', x: 40, y: 700, width: 40 },
      { str: 'Description', x: 85, y: 700, width: 55 }, // should merge into "Charge Description"
      { str: 'CCY', x: 220, y: 700, width: 25 },
      { str: 'Rate', x: 280, y: 700, width: 30 },
      { str: 'Qty', x: 340, y: 700, width: 20 },
      { str: 'Amount', x: 400, y: 700, width: 40 },
      { str: 'FX Rate', x: 480, y: 700, width: 40 },
      // Row 1 y=680 (all 6 columns filled)
      { str: 'Ocean Freight', x: 40, y: 680, width: 70 },
      { str: 'USD', x: 220, y: 680, width: 25 },
      { str: '2400', x: 280, y: 680, width: 30 },
      { str: '3', x: 340, y: 680, width: 10 },
      { str: '7200', x: 400, y: 680, width: 30 },
      { str: '7.45', x: 480, y: 680, width: 25 },
      // Row 2 y=660 (missing FX column on CNY row — must stay column-aligned!)
      { str: 'DOC Fee', x: 40, y: 660, width: 45 },
      { str: 'CNY', x: 220, y: 660, width: 25 },
      { str: '500', x: 280, y: 660, width: 25 },
      { str: '1', x: 340, y: 660, width: 10 },
      { str: '500', x: 400, y: 660, width: 25 },
    ]

    const rows = clusterPdfTextItems(items)
    expect(rows).toHaveLength(4)
    expect(rows[1]).toEqual(['Charge Description', 'CCY', 'Rate', 'Qty', 'Amount', 'FX Rate'])
    expect(rows[2]).toEqual(['Ocean Freight', 'USD', '2400', '3', '7200', '7.45'])
    expect(rows[3]).toEqual(['DOC Fee', 'CNY', '500', '1', '500'])
  })

  it('extracts text rows end-to-end from a real binary PDF via pdfjs-dist', async () => {
    const pdfBuf = createMinimalTextPdfBuffer([
      { text: 'Charge Description', x: 40, y: 700 },
      { text: 'Currency', x: 220, y: 700 },
      { text: 'Amount', x: 340, y: 700 },
      { text: 'THC', x: 40, y: 680 },
      { text: 'CNY', x: 220, y: 680 },
      { text: '1150', x: 340, y: 680 },
      { text: 'DOC Fee', x: 40, y: 660 },
      { text: 'CNY', x: 220, y: 660 },
      { text: '500', x: 340, y: 660 },
    ])

    const sheets = await parsePdfBuffer(pdfBuf, { disableWorker: true })
    expect(sheets).toHaveLength(1)

    const mapping = detectColumnMapping(sheets[0]!)
    const mapped = applyColumnMapping(sheets[0]!, mapping)
    expect(mapped.rows).toHaveLength(2)
    expect(mapped.rows[0]?.canonicalId).toBe('origin_thc')
    expect(mapped.rows[0]?.item.billedAmount).toBe(1150)
    expect(mapped.rows[1]?.canonicalId).toBe('doc_fee')
  })

  it('rejects legacy .xls files cleanly with UNSUPPORTED_LEGACY_XLS error code', async () => {
    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'legacy-bill.xls')
    await expect(parseFreightFile(fakeFile)).rejects.toSatisfy(
      (err: unknown) => err instanceof FileImportError && err.code === 'UNSUPPORTED_LEGACY_XLS',
    )
  })
})
