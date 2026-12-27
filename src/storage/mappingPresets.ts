import type { ColumnMapping, ParsedSheet, SavedMappingPreset } from '@/importers/tabularTypes'

const STORAGE_KEY = 'freightlint:mapping-presets:v1'

/**
 * Extracts a normalized, deduplicated, sorted token fingerprint from a sheet header row
 * so returning invoices from the same forwarder can auto-recall saved column presets.
 */
export function fingerprintHeaderRow(row: string[] | undefined): string[] {
  if (!row || row.length === 0) return []
  const tokens = new Set<string>()
  for (const cell of row) {
    const norm = cell
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9\u4E00-\u9FFF]+/g, '')
    if (norm.length >= 2) {
      tokens.add(norm)
    }
  }
  return Array.from(tokens).sort()
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const setA = new Set(a)
  let intersect = 0
  for (const token of b) {
    if (setA.has(token)) intersect += 1
  }
  const union = setA.size + new Set(b).size - intersect
  return union > 0 ? intersect / union : 0
}

export interface AutoPresetMatch {
  preset: SavedMappingPreset
  /** Matched header row index inside the current sheet (adjusts cleanly if title rows shifted). */
  matchedHeaderRowIndex: number
  /** Jaccard similarity score in [0, 1]. */
  score: number
}

/**
 * Finds the strongest saved forwarder mapping preset whose header fingerprint matches
 * the incoming sheet (threshold >= 0.75 Jaccard similarity across the top 8 rows).
 */
export function findMatchingPreset(
  sheet: ParsedSheet,
  presets: SavedMappingPreset[],
  minScore = 0.75,
): AutoPresetMatch | null {
  const candidates = presets.filter(
    (p) => Array.isArray(p.headerFingerprint) && p.headerFingerprint.length >= 2,
  )
  if (candidates.length === 0 || sheet.rows.length === 0) return null

  const scanLimit = Math.min(sheet.rows.length, 8)
  const rowFingerprints: string[][] = []
  for (let r = 0; r < scanLimit; r++) {
    rowFingerprints.push(fingerprintHeaderRow(sheet.rows[r]))
  }

  let best: AutoPresetMatch | null = null
  for (const preset of candidates) {
    const fp = preset.headerFingerprint!
    for (let r = 0; r < scanLimit; r++) {
      const score = jaccardSimilarity(fp, rowFingerprints[r]!)
      if (score >= minScore && (!best || score > best.score)) {
        best = {
          preset,
          matchedHeaderRowIndex: r,
          score,
        }
      }
    }
  }
  return best
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    return null
  }
  return null
}

export function loadMappingPresets(): SavedMappingPreset[] {
  const storage = getSafeStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as SavedMappingPreset[]
  } catch {
    return []
  }
}

export function saveMappingPreset(
  name: string,
  mapping: ColumnMapping,
  headerRow?: string[],
): SavedMappingPreset[] {
  const trimmed = name.trim()
  if (!trimmed) return loadMappingPresets()

  const existing = loadMappingPresets()
  const now = new Date().toISOString()
  const existingIdx = existing.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase())
  const headerFingerprint = headerRow ? fingerprintHeaderRow(headerRow) : undefined

  const preset: SavedMappingPreset = {
    id: existingIdx >= 0 ? existing[existingIdx]!.id : `preset-${Date.now()}`,
    name: trimmed,
    mapping: {
      headerRowIndex: mapping.headerRowIndex,
      columns: { ...mapping.columns },
    },
    headerFingerprint:
      headerFingerprint && headerFingerprint.length >= 2
        ? headerFingerprint
        : existingIdx >= 0
          ? existing[existingIdx]!.headerFingerprint
          : undefined,
    updatedAt: now,
  }

  const next =
    existingIdx >= 0
      ? existing.map((p, idx) => (idx === existingIdx ? preset : p))
      : [preset, ...existing]

  const storage = getSafeStorage()
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota errors cleanly
    }
  }
  return next
}

export function deleteMappingPreset(id: string): SavedMappingPreset[] {
  const next = loadMappingPresets().filter((p) => p.id !== id)
  const storage = getSafeStorage()
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore
    }
  }
  return next
}

export function replaceMappingPresets(presets: SavedMappingPreset[]): SavedMappingPreset[] {
  const storage = getSafeStorage()
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(presets))
    } catch {
      // Ignore
    }
  }
  return presets
}
