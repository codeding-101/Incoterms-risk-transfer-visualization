import type { ParsedSheet } from './tabularTypes'
import { normalizeFullWidthText } from './textNormalize'

/**
 * Common PDF page-chrome footers/headers (pagination, print timestamps) that should be
 * excluded BEFORE inferring dominant table X column anchors.
 */
const PDF_PAGE_CHROME_RE =
  /^(?:(?:page|p\.)\s*\d+\s*(?:of|\/)\s*\d+|第\s*\d+\s*页(?:\s*[/共]\s*共?\s*\d+\s*页)?|\d+\s*\/\s*\d+\s*页|printed\s*(?:on|at)\s*[:\-]?\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|打印(?:时间|日期)\s*[:\-]?\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)$/i

function isPdfPageChromeRow(cells: MergedCell[]): boolean {
  const joined = normalizeFullWidthText(cells.map((c) => c.text).join(' '))
    .replace(/\s+/g, ' ')
    .trim()
  if (!joined) return true
  if (PDF_PAGE_CHROME_RE.test(joined)) return true
  if (
    cells.length >= 2 &&
    cells.every((c) => PDF_PAGE_CHROME_RE.test(normalizeFullWidthText(c.text).replace(/\s+/g, ' ').trim()))
  ) {
    return true
  }
  return false
}

export interface PdfTextItem {
  str: string
  x: number
  y: number
  width: number
}

interface MergedCell {
  text: string
  xStart: number
  xEnd: number
}

/**
 * Reconstructs tabular rows & columns from raw PDF text items using (x, y) coordinates.
 * Pure function so it can be unit-tested deterministically without browser canvas/DOM.
 */
export function clusterPdfTextItems(
  items: PdfTextItem[],
  options?: {
    yTolerance?: number
    intraCellGap?: number
    columnSnapTolerance?: number
  },
): string[][] {
  const yTolerance = options?.yTolerance ?? 4.5
  const intraCellGap = options?.intraCellGap ?? 12
  const columnSnapTolerance = options?.columnSnapTolerance ?? 28

  const cleaned = items
    .map((item) => ({ ...item, str: item.str.replace(/\s+/g, ' ').trim() }))
    .filter((item) => item.str.length > 0)

  if (cleaned.length === 0) return []

  // Sort top-to-bottom (higher y first in PDF coordinate space), then left-to-right
  const sorted = [...cleaned].sort((a, b) => {
    if (Math.abs(b.y - a.y) > yTolerance) return b.y - a.y
    return a.x - b.x
  })

  // 1. Cluster items into visual horizontal rows
  const visualRows: Array<{ anchorY: number; items: PdfTextItem[] }> = []
  for (const item of sorted) {
    const last = visualRows[visualRows.length - 1]
    if (last && Math.abs(item.y - last.anchorY) <= yTolerance) {
      last.items.push(item)
    } else {
      visualRows.push({ anchorY: item.y, items: [item] })
    }
  }

  // 2. Within each row, merge close adjacent fragments into logical cells
  const rawRowCells: MergedCell[][] = visualRows.map((row) => {
    const ordered = [...row.items].sort((a, b) => a.x - b.x)
    const cells: MergedCell[] = []

    for (const item of ordered) {
      const prev = cells[cells.length - 1]
      const itemEnd = item.x + Math.max(item.width, item.str.length * 4)
      if (prev && item.x - prev.xEnd <= intraCellGap) {
        const needsSpace = item.x - prev.xEnd > 1.5
        prev.text = needsSpace ? `${prev.text} ${item.str}` : `${prev.text}${item.str}`
        prev.xEnd = Math.max(prev.xEnd, itemEnd)
      } else {
        cells.push({ text: item.str, xStart: item.x, xEnd: itemEnd })
      }
    }
    return cells
  })

  // Strip PDF pagination/print-timestamp chrome rows before column-anchor inference
  const rowCells = rawRowCells.filter((cells) => !isPdfPageChromeRow(cells))
  if (rowCells.length === 0) return []

  // 3. Infer dominant X column anchors from multi-column rows (>= 3 cells)
  const tableLikeRows = rowCells.filter((r) => r.length >= 3)
  if (tableLikeRows.length < 2) {
    return rowCells.map((r) => r.map((c) => c.text))
  }

  // Collect xStart centers and cluster them into column anchors
  const allStarts = tableLikeRows.flatMap((r) => r.map((c) => c.xStart)).sort((a, b) => a - b)
  const anchors: number[] = []
  for (const x of allStarts) {
    const existingIdx = anchors.findIndex((a) => Math.abs(a - x) <= columnSnapTolerance)
    if (existingIdx === -1) {
      anchors.push(x)
    }
  }
  anchors.sort((a, b) => a - b)

  // 4. Snap multi-column rows onto column anchors so empty middle cells stay aligned
  return rowCells.map((cells) => {
    if (cells.length <= 2) {
      return cells.map((c) => c.text)
    }

    const aligned = new Array<string>(anchors.length).fill('')
    for (const cell of cells) {
      let bestCol = 0
      let bestDist = Number.POSITIVE_INFINITY
      for (let c = 0; c < anchors.length; c++) {
        const dist = Math.abs(cell.xStart - anchors[c]!)
        if (dist < bestDist) {
          bestDist = dist
          bestCol = c
        }
      }
      aligned[bestCol] = aligned[bestCol] ? `${aligned[bestCol]} ${cell.text}` : cell.text
    }

    while (aligned.length > 0 && aligned[aligned.length - 1] === '') {
      aligned.pop()
    }
    return aligned
  })
}

let workerInitialized = false

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  options?: { disableWorker?: boolean },
): Promise<ParsedSheet[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

  if (!options?.disableWorker && !workerInitialized && typeof window !== 'undefined') {
    const workerModule = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default
    workerInitialized = true
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
  })

  const pageSheets: ParsedSheet[] = []
  const combinedRows: string[][] = []

  try {
    const doc = await loadingTask.promise

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const content = await page.getTextContent()

      const items: PdfTextItem[] = []
      for (const raw of content.items) {
        if ('str' in raw && typeof raw.str === 'string' && 'transform' in raw && Array.isArray(raw.transform)) {
          items.push({
            str: raw.str,
            x: Number(raw.transform[4] ?? 0),
            y: Number(raw.transform[5] ?? 0),
            width: Number(raw.width ?? 0),
          })
        }
      }

      const rows = clusterPdfTextItems(items)
      if (rows.length > 0) {
        pageSheets.push({
          name: `Page ${p}`,
          rows,
          sourceType: 'pdf',
        })
        combinedRows.push(...rows)
      }
    }
  } finally {
    await loadingTask.destroy()
  }

  if (pageSheets.length === 0) {
    throw new Error('PDF_SCANNED_OR_EMPTY')
  }

  if (pageSheets.length > 1) {
    return [
      {
        name: `All Pages (${pageSheets.length})`,
        rows: combinedRows,
        sourceType: 'pdf',
      },
      ...pageSheets,
    ]
  }

  return pageSheets
}
