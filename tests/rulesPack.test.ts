import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK, type IncotermCode } from '@/rules'
import { parseIsoDate } from '@/domain/primitives/isoDate'

describe('Open-source rules pack schema & referential integrity', () => {
  const chargeIds = new Set(DEFAULT_RULES_PACK.taxonomy.charges.map((c) => c.id))

  it('contains unique canonical charge IDs and non-empty bilingual metadata', () => {
    expect(chargeIds.size).toBe(DEFAULT_RULES_PACK.taxonomy.charges.length)
    expect(chargeIds.size).toBeGreaterThanOrEqual(45)

    for (const c of DEFAULT_RULES_PACK.taxonomy.charges) {
      expect(c.nameZh.trim().length).toBeGreaterThan(0)
      expect(c.nameEn.trim().length).toBeGreaterThan(0)
      expect(c.aliases.length).toBeGreaterThan(0)
    }
  })

  it('references valid canonical charge IDs in all includesCharges arrays', () => {
    for (const c of DEFAULT_RULES_PACK.taxonomy.charges) {
      for (const includedId of c.includesCharges ?? []) {
        expect(chargeIds.has(includedId)).toBe(true)
      }
    }
  })

  it('defines all 11 Incoterms 2020 terms with complete stage coverage', () => {
    const all11: IncotermCode[] = [
      'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP',
    ]
    const requiredStages = [
      'origin_local',
      'export_customs',
      'security_filing',
      'main_carriage',
      'main_surcharge',
      'insurance',
      'destination_local',
      'import_customs',
      'import_duties',
      'destination_delivery',
    ] as const

    for (const term of all11) {
      const entry = DEFAULT_RULES_PACK.incoterms.terms[term]
      expect(entry).toBeDefined()
      for (const stage of requiredStages) {
        expect(['seller', 'buyer', 'negotiable']).toContain(entry.stages[stage])
      }
    }
  })

  it('validates all port benchmark charge IDs exist in taxonomy and have min <= typical <= max', () => {
    const portCodes = Object.keys(DEFAULT_RULES_PACK.portBenchmarks.ports)
    expect(portCodes.length).toBeGreaterThanOrEqual(7)

    for (const code of portCodes) {
      const port = DEFAULT_RULES_PACK.portBenchmarks.ports[code]!
      for (const bucket of ['20GP', '40HQ', 'LCL'] as const) {
        const entries = port.benchmarks[bucket]
        for (const [chargeId, range] of Object.entries(entries)) {
          expect(chargeIds.has(chargeId)).toBe(true)
          expect(range.min).toBeLessThanOrEqual(range.typical)
          expect(range.typical).toBeLessThanOrEqual(range.max)
        }
      }
    }
  })

  it('validates all D&D holiday presets contain strictly valid ISO dates', () => {
    for (const preset of Object.values(DEFAULT_RULES_PACK.ddTariffs.holidayPresets)) {
      expect(preset.dates.length).toBeGreaterThan(0)
      for (const d of preset.dates) {
        expect(() => parseIsoDate(d)).not.toThrow()
      }
    }
  })

  it('validates all D&D tariff templates have consistent schedules, positive rates, and valid holiday links', () => {
    const templateIds = new Set<string>()
    for (const t of DEFAULT_RULES_PACK.ddTariffs.templates) {
      expect(templateIds.has(t.id)).toBe(false)
      templateIds.add(t.id)
      expect(t.isReferenceTemplate).toBe(true)

      if (t.holidayPresetId) {
        expect(DEFAULT_RULES_PACK.ddTariffs.holidayPresets[t.holidayPresetId]).toBeDefined()
      }

      const schedules =
        t.mode === 'combined' ? [t.combined] : [t.demurrage, t.detention]
      for (const sched of schedules) {
        expect(sched).toBeDefined()
        expect(sched!.freeDays).toBeGreaterThanOrEqual(0)
        expect(sched!.tiers.length).toBeGreaterThan(0)
        for (const tier of sched!.tiers) {
          expect(tier.dailyRate).toBeGreaterThan(0)
          if (tier.toDay !== null) {
            expect(tier.toDay).toBeGreaterThanOrEqual(tier.fromDay)
          }
        }
      }
    }
  })
})
