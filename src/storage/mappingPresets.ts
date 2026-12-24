import type { ColumnMapping, SavedMappingPreset } from '@/importers/tabularTypes'

const STORAGE_KEY = 'freightlint:mapping-presets:v1'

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

export function saveMappingPreset(name: string, mapping: ColumnMapping): SavedMappingPreset[] {
  const trimmed = name.trim()
  if (!trimmed) return loadMappingPresets()

  const existing = loadMappingPresets()
  const now = new Date().toISOString()
  const existingIdx = existing.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase())

  const preset: SavedMappingPreset = {
    id: existingIdx >= 0 ? existing[existingIdx]!.id : `preset-${Date.now()}`,
    name: trimmed,
    mapping: {
      headerRowIndex: mapping.headerRowIndex,
      columns: { ...mapping.columns },
    },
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
