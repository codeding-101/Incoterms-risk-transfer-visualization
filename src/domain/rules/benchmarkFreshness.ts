import { diffDays, parseIsoDate } from '@/domain/primitives/isoDate'
import type { RulesPack } from '@/rules/types'

export type BenchmarkPackKind = keyof RulesPack
export type BenchmarkFreshnessStatus = 'custom' | 'fresh' | 'aging' | 'stale'

export interface BenchmarkPackFreshnessItem {
  kind: BenchmarkPackKind
  version: string
  updatedAt: string
  ageDays: number | null
  status: BenchmarkFreshnessStatus
  isCustom: boolean
}

export interface RulesPackFreshnessSummary {
  referenceDate: string
  overallStatus: 'fresh' | 'aging' | 'stale'
  packs: Record<BenchmarkPackKind, BenchmarkPackFreshnessItem>
  staleCount: number
  agingCount: number
}

const AGING_THRESHOLD_DAYS = 180
const STALE_THRESHOLD_DAYS = 365

function todayUtcIso(): string {
  return new Date().toISOString().slice(0, 10)
}

function evaluateSinglePack(
  kind: BenchmarkPackKind,
  version: string,
  updatedAt: string,
  isCustom: boolean,
  referenceDate: string,
): BenchmarkPackFreshnessItem {
  let ageDays: number | null = null
  try {
    parseIsoDate(updatedAt)
    parseIsoDate(referenceDate)
    ageDays = Math.max(0, diffDays(updatedAt, referenceDate))
  } catch {
    ageDays = null
  }

  let status: BenchmarkFreshnessStatus
  if (isCustom) {
    status = 'custom'
  } else if (ageDays === null || ageDays <= AGING_THRESHOLD_DAYS) {
    status = 'fresh'
  } else if (ageDays <= STALE_THRESHOLD_DAYS) {
    status = 'aging'
  } else {
    status = 'stale'
  }

  return {
    kind,
    version,
    updatedAt,
    ageDays,
    status,
    isCustom,
  }
}

/**
 * Pure UTC-calendar freshness audit for all 4 FreightLint reference rule packs.
 * Helps freight auditors verify whether built-in port benchmarks & D&D tariff templates
 * are current or should be checked against latest carrier tariffs / overridden locally.
 */
export function evaluateRulesPackFreshness(
  rulesPack: RulesPack,
  customOverrides: Partial<RulesPack> = {},
  referenceDate: string = todayUtcIso(),
): RulesPackFreshnessSummary {
  const kinds: BenchmarkPackKind[] = ['taxonomy', 'incoterms', 'portBenchmarks', 'ddTariffs']
  const packs = {} as Record<BenchmarkPackKind, BenchmarkPackFreshnessItem>

  let staleCount = 0
  let agingCount = 0

  for (const kind of kinds) {
    const pack = rulesPack[kind]
    const item = evaluateSinglePack(
      kind,
      pack.version,
      pack.updatedAt,
      Boolean(customOverrides[kind]),
      referenceDate,
    )
    packs[kind] = item
    if (item.status === 'stale') staleCount += 1
    else if (item.status === 'aging') agingCount += 1
  }

  const overallStatus = staleCount > 0 ? 'stale' : agingCount > 0 ? 'aging' : 'fresh'

  return {
    referenceDate,
    overallStatus,
    packs,
    staleCount,
    agingCount,
  }
}
