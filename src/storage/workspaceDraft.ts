import type { FindingDecisionMap } from '@/domain/audit/resolution'
import type { BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import type { Locale } from '@/ui/i18n'

const DRAFT_STORAGE_KEY = 'freightlint.workspaceDraft.v1'
const LOCALE_STORAGE_KEY = 'freightlint.locale.v1'

export interface WorkspaceDraftSnapshot {
  version: 1
  savedAt: string
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
  findingDecisions: FindingDecisionMap
}

export function loadSavedLocale(): Locale {
  if (typeof window === 'undefined') return 'zh'
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return raw === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

export function saveLocalePreference(locale: Locale): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function saveWorkspaceDraft(
  payload: Omit<WorkspaceDraftSnapshot, 'version' | 'savedAt'>,
): WorkspaceDraftSnapshot | null {
  if (typeof window === 'undefined') return null
  if (payload.billItems.length === 0) {
    clearWorkspaceDraft()
    return null
  }
  const snapshot: WorkspaceDraftSnapshot = {
    version: 1,
    savedAt: new Date().toISOString(),
    shipment: payload.shipment,
    billItems: payload.billItems,
    quoteItems: payload.quoteItems,
    findingDecisions: payload.findingDecisions,
  }
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(snapshot))
    return snapshot
  } catch {
    return null
  }
}

export function loadWorkspaceDraft(): WorkspaceDraftSnapshot | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<WorkspaceDraftSnapshot>
    if (
      parsed.version !== 1 ||
      typeof parsed.savedAt !== 'string' ||
      !parsed.shipment ||
      !Array.isArray(parsed.billItems) ||
      parsed.billItems.length === 0
    ) {
      return null
    }
    return {
      version: 1,
      savedAt: parsed.savedAt,
      shipment: parsed.shipment,
      billItems: parsed.billItems,
      quoteItems: Array.isArray(parsed.quoteItems) ? parsed.quoteItems : [],
      findingDecisions: parsed.findingDecisions ?? {},
    }
  } catch {
    return null
  }
}

export function clearWorkspaceDraft(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Ignore
  }
}
