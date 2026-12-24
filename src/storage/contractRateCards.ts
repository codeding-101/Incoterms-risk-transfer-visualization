import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'

const STORAGE_KEY = 'freightlint:contract-rate-cards:v1'

export const DEFAULT_CONTRACT_RATE_CARDS: ContractRateCard[] = [
  {
    id: 'rc-pacific-ngb-40hq',
    name: 'Pacific Link · 宁波美西 40HQ 年度协议',
    forwarderName: 'Pacific Link Freight',
    originPortCode: 'CNNGB',
    transportMode: 'FCL',
    containerSize: '40HQ',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    fxMarkupLimitBps: 150,
    notes: '含全包海运 + 宁波标准港杂，汇率加点不超过 1.5%',
    updatedAt: '2026-05-01T00:00:00.000Z',
    items: [
      { id: 'rc1-1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, unit: 'per_container' },
      { id: 'rc1-2', rawName: 'THC 起运港码头费', currency: 'CNY', unitPrice: 1150, unit: 'per_container' },
      { id: 'rc1-3', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, unit: 'per_bl' },
      { id: 'rc1-4', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 35, unit: 'per_bl' },
      { id: 'rc1-5', rawName: 'Seal 封条费', currency: 'CNY', unitPrice: 50, unit: 'per_container' },
      { id: 'rc1-6', rawName: 'VGM 称重费', currency: 'CNY', unitPrice: 80, unit: 'per_container' },
    ],
  },
  {
    id: 'rc-szx-lcl-standard',
    name: '华南欧线标准拼箱协议 · 深圳 LCL',
    forwarderName: 'Pacific Link Freight',
    originPortCode: 'CNSZX',
    transportMode: 'LCL',
    containerSize: 'LCL',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    fxMarkupLimitBps: 150,
    notes: '深圳拼箱标准港杂协议价，防止指定货代虚高收费',
    updatedAt: '2026-05-01T00:00:00.000Z',
    items: [
      { id: 'rc2-1', rawName: 'CFS 拼箱费', currency: 'CNY', unitPrice: 180, unit: 'per_cbm' },
      { id: 'rc2-2', rawName: '进仓登记费', currency: 'CNY', unitPrice: 45, unit: 'per_cbm' },
      { id: 'rc2-3', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 350, unit: 'per_bl' },
      { id: 'rc2-4', rawName: 'ENS 欧线申报费', currency: 'USD', unitPrice: 35, unit: 'per_bl' },
    ],
  },
  {
    id: 'rc-sha-air-us',
    name: '华东美线空运协议 · 上海 PVG AIR',
    forwarderName: 'Pacific Link Freight',
    originPortCode: 'CNSHA',
    transportMode: 'AIR',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    fxMarkupLimitBps: 150,
    notes: 'IATA 1:167 计泡比，含主空运费与固定制单费',
    updatedAt: '2026-05-01T00:00:00.000Z',
    items: [
      { id: 'rc3-1', rawName: 'Air Freight 空运费', currency: 'USD', unitPrice: 4.8, unit: 'per_kg' },
      { id: 'rc3-2', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 300, unit: 'per_bl' },
      { id: 'rc3-3', rawName: '出口报关费', currency: 'CNY', unitPrice: 200, unit: 'per_bl' },
    ],
  },
]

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

export function isValidContractRateCard(c: unknown): c is ContractRateCard {
  if (!c || typeof c !== 'object') return false
  const obj = c as Record<string, unknown>
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.forwarderName === 'string' &&
    (obj.transportMode === 'FCL' || obj.transportMode === 'LCL' || obj.transportMode === 'AIR') &&
    Array.isArray(obj.items)
  )
}

export function loadContractRateCards(): ContractRateCard[] {
  const storage = getSafeStorage()
  if (!storage) return DEFAULT_CONTRACT_RATE_CARDS
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_CONTRACT_RATE_CARDS
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_CONTRACT_RATE_CARDS
    const valid = parsed.filter(isValidContractRateCard)
    return valid.length > 0 ? valid : DEFAULT_CONTRACT_RATE_CARDS
  } catch {
    return DEFAULT_CONTRACT_RATE_CARDS
  }
}

export function saveContractRateCards(cards: ContractRateCard[]): ContractRateCard[] {
  const storage = getSafeStorage()
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(cards))
    } catch {
      // ignore quota errors
    }
  }
  return cards
}

export function upsertContractRateCard(
  existing: ContractRateCard[],
  card: Omit<ContractRateCard, 'id' | 'updatedAt'> & { id?: string },
): ContractRateCard[] {
  const now = new Date().toISOString()
  const id = card.id ?? `rc-${Date.now()}`
  const nextCard: ContractRateCard = {
    ...card,
    id,
    updatedAt: now,
  }
  const idx = existing.findIndex((c) => c.id === id)
  const next = idx >= 0 ? existing.map((c, i) => (i === idx ? nextCard : c)) : [nextCard, ...existing]
  return saveContractRateCards(next)
}

export function deleteContractRateCard(existing: ContractRateCard[], id: string): ContractRateCard[] {
  const next = existing.filter((c) => c.id !== id)
  return saveContractRateCards(next)
}
