import type { ParsedSheet } from './tabularTypes'

/**
 * Decodes raw CSV bytes cleanly: tries strict UTF-8 first (stripping optional BOM),
 * then falls back to GB18030/GBK for Chinese Windows Excel CSV exports.
 */
export function decodeCsvBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return utf8.replace(/^\uFEFF/, '')
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '')
    }
  }
}

export async function parseCsvBuffer(
  buffer: ArrayBuffer,
  fileName = 'CSV',
): Promise<ParsedSheet[]> {
  const Papa = (await import('papaparse')).default
  const text = decodeCsvBytes(buffer)

  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: 'greedy',
  })

  const rows: string[][] = (parsed.data ?? []).map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : [],
  )

  return [
    {
      name: fileName.replace(/\.csv$/i, '') || 'CSV',
      rows,
      sourceType: 'csv',
    },
  ]
}
