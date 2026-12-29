import type { ChargeTaxonomyPack } from '@/rules/types'

export interface LearnedChargeAlias {
  canonicalId: string
  nameZh: string
  nameEn: string
  alias: string
}

function normAliasKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * Pure deterministic alias learner: appends a user-encountered forwarder charge name
 * to the chosen canonical entry in ChargeTaxonomyPack without mutating the input pack.
 */
export function learnChargeAlias(
  taxonomy: ChargeTaxonomyPack,
  canonicalId: string,
  rawAlias: string,
): { taxonomy: ChargeTaxonomyPack; added: boolean; normalizedAlias: string } {
  const cleaned = rawAlias.trim().replace(/\s+/g, ' ')
  if (cleaned.length < 2) {
    return { taxonomy, added: false, normalizedAlias: cleaned }
  }

  const targetIdx = taxonomy.charges.findIndex((c) => c.id === canonicalId)
  if (targetIdx === -1) {
    return { taxonomy, added: false, normalizedAlias: cleaned }
  }

  const key = normAliasKey(cleaned)
  const target = taxonomy.charges[targetIdx]!
  const alreadyPresent = target.aliases.some((a) => normAliasKey(a) === key)
  if (alreadyPresent) {
    return { taxonomy, added: false, normalizedAlias: cleaned }
  }

  const nextCharges = taxonomy.charges.map((c, idx) =>
    idx === targetIdx ? { ...c, aliases: [...c.aliases, cleaned] } : c,
  )

  return {
    taxonomy: {
      ...taxonomy,
      charges: nextCharges,
    },
    added: true,
    normalizedAlias: cleaned,
  }
}

/**
 * Lists all custom learned aliases present in `activeTaxonomy` that are not part of `defaultTaxonomy`.
 */
export function listLearnedAliases(
  activeTaxonomy: ChargeTaxonomyPack,
  defaultTaxonomy: ChargeTaxonomyPack,
): LearnedChargeAlias[] {
  const defaultAliasSets = new Map<string, Set<string>>()
  for (const c of defaultTaxonomy.charges) {
    defaultAliasSets.set(c.id, new Set(c.aliases.map(normAliasKey)))
  }

  const learned: LearnedChargeAlias[] = []
  for (const c of activeTaxonomy.charges) {
    const baseSet = defaultAliasSets.get(c.id) ?? new Set<string>()
    for (const alias of c.aliases) {
      if (!baseSet.has(normAliasKey(alias))) {
        learned.push({
          canonicalId: c.id,
          nameZh: c.nameZh,
          nameEn: c.nameEn,
          alias,
        })
      }
    }
  }
  return learned
}

/**
 * Removes a user-learned alias from `activeTaxonomy` while protecting all built-in default aliases.
 */
export function removeLearnedAlias(
  activeTaxonomy: ChargeTaxonomyPack,
  defaultTaxonomy: ChargeTaxonomyPack,
  canonicalId: string,
  aliasToRemove: string,
): { taxonomy: ChargeTaxonomyPack; removed: boolean } {
  const removeKey = normAliasKey(aliasToRemove)
  const defaultEntry = defaultTaxonomy.charges.find((c) => c.id === canonicalId)
  const isBuiltIn = defaultEntry?.aliases.some((a) => normAliasKey(a) === removeKey) ?? false
  if (isBuiltIn) {
    return { taxonomy: activeTaxonomy, removed: false }
  }

  let removed = false
  const nextCharges = activeTaxonomy.charges.map((c) => {
    if (c.id !== canonicalId) return c
    const filtered = c.aliases.filter((a) => {
      if (normAliasKey(a) === removeKey) {
        removed = true
        return false
      }
      return true
    })
    return { ...c, aliases: filtered }
  })

  return {
    taxonomy: removed ? { ...activeTaxonomy, charges: nextCharges } : activeTaxonomy,
    removed,
  }
}

/**
 * Forward-compatible taxonomy merger: merges a user's saved custom taxonomy override (e.g., from an
 * earlier version after clicking "Map Alias") with the latest built-in `defaultTaxonomy` so newly
 * added built-in canonical charges (like `trucking_waiting`) and newly added built-in aliases
 * (like `DROP-OFF`) are never shadowed while preserving all custom charges & user-learned aliases.
 */
export function mergeTaxonomyWithDefaults(
  customTaxonomy: ChargeTaxonomyPack,
  defaultTaxonomy: ChargeTaxonomyPack,
): ChargeTaxonomyPack {
  const defaultById = new Map(defaultTaxonomy.charges.map((c) => [c.id, c]))
  const seenIds = new Set<string>()

  const mergedCharges = customTaxonomy.charges.map((customEntry) => {
    seenIds.add(customEntry.id)
    const builtIn = defaultById.get(customEntry.id)
    if (!builtIn) return customEntry

    const aliasKeys = new Set(customEntry.aliases.map(normAliasKey))
    const mergedAliases = [...customEntry.aliases]
    for (const defAlias of builtIn.aliases) {
      const k = normAliasKey(defAlias)
      if (!aliasKeys.has(k)) {
        aliasKeys.add(k)
        mergedAliases.push(defAlias)
      }
    }
    const mergedIncludes =
      customEntry.includesCharges || builtIn.includesCharges
        ? Array.from(
            new Set([
              ...(customEntry.includesCharges ?? []),
              ...(builtIn.includesCharges ?? []),
            ]),
          )
        : undefined
    return {
      ...customEntry,
      ...(mergedIncludes ? { includesCharges: mergedIncludes } : {}),
      aliases: mergedAliases,
    }
  })

  for (const builtIn of defaultTaxonomy.charges) {
    if (!seenIds.has(builtIn.id)) {
      mergedCharges.push(builtIn)
    }
  }

  return {
    ...defaultTaxonomy,
    ...customTaxonomy,
    charges: mergedCharges,
  }
}
