import type { ChargeStage, ChargeTaxonomyEntry, ChargeTaxonomyPack } from '@/rules/types'

export type MatchConfidence = 'exact' | 'alias' | 'unrecognized'

export interface NormalizedCharge {
  rawName: string
  canonicalId: string | null
  entry: ChargeTaxonomyEntry | null
  stage: ChargeStage
  matchedAlias: string | null
  confidence: MatchConfidence
}

interface CompiledAlias {
  entry: ChargeTaxonomyEntry
  rawAlias: string
  normalizedAlias: string
  isAsciiOnly: boolean
  regex: RegExp | null
}

function normalizeText(input: string): string {
  return input
    .toUpperCase()
    .replace(/[（）()【】[\]{}:：,，;；·•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isPureAsciiAlias(text: string): boolean {
  return /^[\x20-\x7E]+$/.test(text)
}

export class ChargeNormalizer {
  private readonly exactMap = new Map<string, CompiledAlias>()
  private readonly compiledAliases: CompiledAlias[] = []

  constructor(taxonomy: ChargeTaxonomyPack) {
    for (const entry of taxonomy.charges) {
      const candidates = [entry.nameZh, entry.nameEn, ...entry.aliases]
      for (const alias of candidates) {
        const normalizedAlias = normalizeText(alias)
        if (!normalizedAlias) continue

        const ascii = isPureAsciiAlias(normalizedAlias)
        const compiled: CompiledAlias = {
          entry,
          rawAlias: alias,
          normalizedAlias,
          isAsciiOnly: ascii,
          regex: ascii
            ? new RegExp(`(?<![A-Z0-9])${escapeRegex(normalizedAlias)}(?![A-Z0-9])`, 'i')
            : null,
        }

        if (!this.exactMap.has(normalizedAlias)) {
          this.exactMap.set(normalizedAlias, compiled)
        }
        this.compiledAliases.push(compiled)
      }
    }

    // Prioritize longer, more specific aliases first (e.g. "OCEAN FREIGHT ALL IN" before "OCEAN FREIGHT", "DTHC" before "THC")
    this.compiledAliases.sort((a, b) => b.normalizedAlias.length - a.normalizedAlias.length)
  }

  normalize(rawName: string): NormalizedCharge {
    const cleaned = normalizeText(rawName)
    if (!cleaned) {
      return {
        rawName,
        canonicalId: null,
        entry: null,
        stage: 'other',
        matchedAlias: null,
        confidence: 'unrecognized',
      }
    }

    const exact = this.exactMap.get(cleaned)
    if (exact) {
      return {
        rawName,
        canonicalId: exact.entry.id,
        entry: exact.entry,
        stage: exact.entry.stage,
        matchedAlias: exact.rawAlias,
        confidence: 'exact',
      }
    }

    for (const candidate of this.compiledAliases) {
      const matched = candidate.isAsciiOnly
        ? candidate.regex!.test(cleaned)
        : cleaned.includes(candidate.normalizedAlias)

      if (matched) {
        return {
          rawName,
          canonicalId: candidate.entry.id,
          entry: candidate.entry,
          stage: candidate.entry.stage,
          matchedAlias: candidate.rawAlias,
          confidence: 'alias',
        }
      }
    }

    return {
      rawName,
      canonicalId: null,
      entry: null,
      stage: 'other',
      matchedAlias: null,
      confidence: 'unrecognized',
    }
  }
}
