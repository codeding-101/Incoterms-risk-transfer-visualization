import { parseCsvBuffer } from './csvImporter'
import { parseXlsxBuffer } from './excelImporter'
import { parsePdfBuffer } from './pdfImporter'
import type { ParsedSheet } from './tabularTypes'

export type FileImportErrorCode =
  | 'UNSUPPORTED_LEGACY_XLS'
  | 'UNSUPPORTED_FORMAT'
  | 'PDF_SCANNED_OR_EMPTY'
  | 'EMPTY_FILE'
  | 'PARSE_FAILED'

export class FileImportError extends Error {
  readonly code: FileImportErrorCode

  constructor(code: FileImportErrorCode, message: string) {
    super(message)
    this.code = code
    this.name = 'FileImportError'
  }
}

export async function parseFreightFile(file: File): Promise<ParsedSheet[]> {
  const lower = file.name.toLowerCase()

  if (lower.endsWith('.xls')) {
    throw new FileImportError(
      'UNSUPPORTED_LEGACY_XLS',
      'Legacy Excel 97-2003 (.xls) is disabled for security; please save as .xlsx or .csv.',
    )
  }

  const buffer = await file.arrayBuffer()
  let sheets: ParsedSheet[]

  try {
    if (lower.endsWith('.xlsx')) {
      sheets = await parseXlsxBuffer(buffer)
    } else if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      sheets = await parseCsvBuffer(buffer, file.name)
    } else if (lower.endsWith('.pdf')) {
      sheets = await parsePdfBuffer(buffer)
    } else {
      throw new FileImportError('UNSUPPORTED_FORMAT', `Unsupported file type: ${file.name}`)
    }
  } catch (err) {
    if (err instanceof FileImportError) throw err
    if (err instanceof Error && err.message === 'PDF_SCANNED_OR_EMPTY') {
      throw new FileImportError(
        'PDF_SCANNED_OR_EMPTY',
        'No extractable text layer found in PDF (likely scanned image PDF).',
      )
    }
    throw new FileImportError(
      'PARSE_FAILED',
      err instanceof Error ? err.message : 'Failed to parse file locally.',
    )
  }

  if (sheets.length === 0) {
    throw new FileImportError('EMPTY_FILE', 'File contains no readable tabular rows.')
  }

  return sheets
}
