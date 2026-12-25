import type { CurrencyCode, TransportMode } from '@/rules/types'
import type {
  AuditSeverity,
  CustomPolicyAction,
  CustomPolicyRule,
} from '@/domain/audit/types'

const STORAGE_KEY = 'freightlint.customPolicies.v1'

const VALID_ACTIONS = new Set<CustomPolicyAction>([
  'BLOCK_CHARGE',
  'MAX_UNIT_PRICE',
  'MAX_LINE_TOTAL',
  'REQUIRE_APPROVAL_OVER',
])
const VALID_SEVERITIES = new Set<AuditSeverity>(['error', 'warning', 'advisory'])
const VALID_CURRENCIES = new Set<CurrencyCode>(['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY'])
const VALID_MODES = new Set<TransportMode>(['FCL', 'LCL', 'AIR'])

/**
 * Curated real-world enterprise logistics compliance presets.
 * Ship disabled by default so standard built-in R1–R13 behavior stays pristine until toggled on.
 */
export const DEFAULT_CUSTOM_POLICY_PRESETS: CustomPolicyRule[] = [
  {
    id: 'pol-block-gray-fees',
    name: '禁收灰色/加急/疏通类无票杂费',
    enabled: false,
    action: 'BLOCK_CHARGE',
    severity: 'error',
    keywordPattern: '加急|疏通|茶水|关系|VIP|礼金|expedite|urgent|facilitation',
    policyNote: '内控红线：未经事前书面特批的灰色加急/疏通费一律驳回',
    updatedAt: '2026-01-01',
  },
  {
    id: 'pol-cap-doc-fee',
    name: '严控文件费 (DOC) 单价 ≤ CNY 500',
    enabled: false,
    action: 'MAX_UNIT_PRICE',
    severity: 'warning',
    canonicalId: 'doc_fee',
    limitAmount: 500,
    limitCurrency: 'CNY',
    policyNote: '公司标准：海运出口单证/文件费每票封顶 CNY 500',
    updatedAt: '2026-01-01',
  },
  {
    id: 'pol-cap-thc-fcl',
    name: '整箱起运港 THC 单柜上限 CNY 1,200',
    enabled: false,
    action: 'MAX_UNIT_PRICE',
    severity: 'warning',
    canonicalId: 'origin_thc',
    transportMode: 'FCL',
    limitAmount: 1200,
    limitCurrency: 'CNY',
    policyNote: '船东实报实销上限：40HQ 起运港 THC 不超过 CNY 1,200/柜',
    updatedAt: '2026-01-01',
  },
  {
    id: 'pol-approval-15k',
    name: '单行超 CNY 15,000 须财务总监复核',
    enabled: false,
    action: 'REQUIRE_APPROVAL_OVER',
    severity: 'advisory',
    limitAmount: 15000,
    limitCurrency: 'CNY',
    policyNote: '付款内控：单笔超 1.5 万人民币科目须附二级审批单',
    updatedAt: '2026-01-01',
  },
]

export function isValidCustomPolicyRule(input: unknown): input is CustomPolicyRule {
  if (!input || typeof input !== 'object') return false
  const p = input as Partial<CustomPolicyRule>
  if (typeof p.id !== 'string' || p.id.trim().length === 0) return false
  if (typeof p.name !== 'string' || p.name.trim().length === 0) return false
  if (typeof p.enabled !== 'boolean') return false
  if (!p.action || !VALID_ACTIONS.has(p.action)) return false
  if (!p.severity || !VALID_SEVERITIES.has(p.severity)) return false
  if (p.limitAmount !== undefined && (typeof p.limitAmount !== 'number' || !Number.isFinite(p.limitAmount) || p.limitAmount < 0)) {
    return false
  }
  if (p.limitCurrency !== undefined && !VALID_CURRENCIES.has(p.limitCurrency)) return false
  if (p.transportMode !== undefined && !VALID_MODES.has(p.transportMode)) return false
  return true
}

function clonePresets(): CustomPolicyRule[] {
  return DEFAULT_CUSTOM_POLICY_PRESETS.map((p) => ({ ...p }))
}

export function loadCustomPolicies(): CustomPolicyRule[] {
  if (typeof localStorage === 'undefined') return clonePresets()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return clonePresets()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return clonePresets()
    return parsed.filter(isValidCustomPolicyRule)
  } catch {
    return clonePresets()
  }
}

export function saveCustomPolicies(policies: CustomPolicyRule[]): CustomPolicyRule[] {
  const valid = policies.filter(isValidCustomPolicyRule)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(valid))
    } catch {
      // ignore storage quota errors
    }
  }
  return valid
}

export function upsertCustomPolicy(
  existing: CustomPolicyRule[],
  draft: Omit<CustomPolicyRule, 'id' | 'updatedAt'> & { id?: string },
): CustomPolicyRule[] {
  const now = new Date().toISOString().slice(0, 10)
  const id = draft.id?.trim() || `pol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const nextRule: CustomPolicyRule = {
    ...draft,
    id,
    name: draft.name.trim() || 'Untitled Policy',
    canonicalId: draft.canonicalId?.trim() || undefined,
    keywordPattern: draft.keywordPattern?.trim() || undefined,
    forwarderPattern: draft.forwarderPattern?.trim() || undefined,
    originPortCode: draft.originPortCode?.trim().toUpperCase() || undefined,
    policyNote: draft.policyNote?.trim() || undefined,
    updatedAt: now,
  }
  const idx = existing.findIndex((p) => p.id === id)
  const updated =
    idx >= 0
      ? existing.map((p, i) => (i === idx ? nextRule : p))
      : [nextRule, ...existing]
  return saveCustomPolicies(updated)
}

export function toggleCustomPolicy(existing: CustomPolicyRule[], id: string): CustomPolicyRule[] {
  const now = new Date().toISOString().slice(0, 10)
  return saveCustomPolicies(
    existing.map((p) => (p.id === id ? { ...p, enabled: !p.enabled, updatedAt: now } : p)),
  )
}

export function deleteCustomPolicy(existing: CustomPolicyRule[], id: string): CustomPolicyRule[] {
  return saveCustomPolicies(existing.filter((p) => p.id !== id))
}
