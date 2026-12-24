import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { validateRulePackJson } from '@/rules/rulePackValidator'
import {
  computeBenchmarkRatesFromBase,
  fetchPublicBenchmarkFxRates,
} from '@/importers/fxFetcher'
import {
  buildOpenAiExtractPayload,
  extractChargesWithAi,
  parseAiExtractedJson,
} from '@/importers/aiExtractor'
import { DEFAULT_AI_SETTINGS } from '@/storage/aiSettings'

describe('Phase 6 optional extensions: ECB FX fetcher, Rule Pack Validator, and BYOK/Ollama Extractor', () => {
  describe('Public ECB reference FX fetcher', () => {
    it('computes accurate cross-rates into CNY and USD settlement currencies', () => {
      // Suppose 1 EUR = 1.08 USD, 7.776 CNY, 0.85 GBP
      const cnyBench = computeBenchmarkRatesFromBase(
        'EUR',
        { USD: 1.08, CNY: 7.776, GBP: 0.85 },
        'CNY',
      )
      expect(cnyBench.USD).toBe(7.2) // 7.776 / 1.08 = 7.2000
      expect(cnyBench.EUR).toBe(7.776)
      expect(cnyBench.CNY).toBeUndefined()

      const usdBench = computeBenchmarkRatesFromBase(
        'EUR',
        { USD: 1.08, CNY: 7.776 },
        'USD',
      )
      expect(usdBench.EUR).toBe(1.08)
      expect(usdBench.CNY).toBe(0.1389) // 1.08 / 7.776
    })

    it('fetches and normalizes mocked Frankfurter/ECB response cleanly and handles offline errors', async () => {
      const mockFetch = (async () =>
        new Response(
          JSON.stringify({
            base: 'EUR',
            date: '2026-12-23',
            rates: { USD: 1.08, CNY: 7.776, GBP: 0.85, HKD: 8.4, JPY: 165 },
          }),
          { status: 200 },
        )) as unknown as typeof fetch

      const res = await fetchPublicBenchmarkFxRates('CNY', mockFetch)
      expect(res.sourceDate).toBe('2026-12-23')
      expect(res.rates.USD).toBe(7.2)
      expect(res.rates.EUR).toBe(7.776)

      const failFetch = (async () => new Response('Unavailable', { status: 503 })) as unknown as typeof fetch
      await expect(fetchPublicBenchmarkFxRates('CNY', failFetch)).rejects.toThrow(/503/)
    })
  })

  describe('Community Rule Pack JSON Validator', () => {
    it('validates all 4 official built-in rule packs with zero issues', () => {
      expect(validateRulePackJson('taxonomy', DEFAULT_RULES_PACK.taxonomy, DEFAULT_RULES_PACK).valid).toBe(true)
      expect(validateRulePackJson('incoterms', DEFAULT_RULES_PACK.incoterms, DEFAULT_RULES_PACK).valid).toBe(true)
      expect(validateRulePackJson('portBenchmarks', DEFAULT_RULES_PACK.portBenchmarks, DEFAULT_RULES_PACK).valid).toBe(true)
      expect(validateRulePackJson('ddTariffs', DEFAULT_RULES_PACK.ddTariffs, DEFAULT_RULES_PACK).valid).toBe(true)
    })

    it('catches duplicate charge IDs and broken includesCharges references in taxonomy pack', () => {
      const badTaxonomy = {
        version: '1.0.0',
        charges: [
          { id: 'dup', nameZh: 'A', nameEn: 'A', expectedUnitFcl: 'per_bl', expectedUnitLcl: 'per_bl', aliases: ['A'] },
          {
            id: 'dup',
            nameZh: 'B',
            nameEn: 'B',
            expectedUnitFcl: 'per_bl',
            expectedUnitLcl: 'per_bl',
            includesCharges: ['ghost_charge'],
            aliases: ['B'],
          },
        ],
      }
      const res = validateRulePackJson('taxonomy', badTaxonomy, DEFAULT_RULES_PACK)
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.path.includes('charges[1].id'))).toBe(true)
      expect(res.issues.some((i) => i.path.includes('includesCharges'))).toBe(true)
    })

    it('catches invalid benchmark ranges (min > max) and unknown charge IDs in portBenchmarks', () => {
      const badPorts = {
        version: '1.0.0',
        ports: {
          VNSGN: {
            nameZh: '胡志明港',
            nameEn: 'Ho Chi Minh',
            benchmarks: {
              '20GP': {
                unknown_charge_xyz: { currency: 'USD', unit: 'per_container', min: 100, typical: 120, max: 150 },
                origin_thc: { currency: 'USD', unit: 'per_container', min: 200, typical: 150, max: 100 },
              },
              '40HQ': {},
              LCL: {},
            },
          },
        },
      }
      const res = validateRulePackJson('portBenchmarks', badPorts, DEFAULT_RULES_PACK)
      expect(res.valid).toBe(false)
      expect(res.issues.some((i) => i.path.includes('unknown_charge_xyz'))).toBe(true)
      expect(res.issues.some((i) => i.path.includes('origin_thc'))).toBe(true)
    })

    it('catches invalid ISO holiday dates and dangling holidayPresetId in ddTariffs', () => {
      const badDD = {
        version: '1.0.0',
        holidayPresets: {
          BAD: { nameZh: 'Bad', nameEn: 'Bad', dates: ['2025-02-29'] },
        },
        templates: [
          {
            id: 'T1',
            currency: 'USD',
            mode: 'combined',
            holidayPresetId: 'MISSING_PRESET',
          },
        ],
      }
      const res = validateRulePackJson('ddTariffs', badDD, DEFAULT_RULES_PACK)
      expect(res.valid).toBe(false)
      expect(res.issues.length).toBeGreaterThanOrEqual(3)
    })
  })

  describe('Optional BYOK / Local Ollama direct extractor', () => {
    it('strips markdown fences and normalizes AI-extracted JSON rows cleanly', () => {
      const modelOutput = `Here are the extracted fees:\n\`\`\`json
[
  {"rawName": "Ocean Freight All-In", "currency": "USD", "unitPrice": 2400, "quantity": 3, "unit": "per_container", "billedAmount": 7200, "billedFxRate": 7.45},
  {"rawName": "提单费", "currency": "CNY", "unitPrice": 550, "quantity": 3, "unit": "per_container", "billedAmount": 1650, "billedFxRate": null}
]
\`\`\``
      const drafts = parseAiExtractedJson(modelOutput, {
        shipment: { settlementCurrency: 'CNY', transportMode: 'FCL' },
      })
      expect(drafts).toHaveLength(2)
      expect(drafts[0]).toMatchObject({
        canonicalId: 'ocean_freight_all_in',
        currency: 'USD',
        billedAmount: 7200,
        billedFxRate: 7.45,
      })
      expect(drafts[1]).toMatchObject({
        canonicalId: 'doc_fee',
        currency: 'CNY',
        billedAmount: 1650,
      })
    })

    it('builds multimodal vision payload when an image data URL is supplied and extracts via mocked endpoint', async () => {
      const payload = buildOpenAiExtractPayload({
        model: 'qwen2.5vl:7b',
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      })
      expect(Array.isArray(payload.messages[1]?.content)).toBe(true)

      const mockFetch = (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify([
                    { rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container', billedAmount: 2300, billedFxRate: null },
                  ]),
                },
              },
            ],
          }),
          { status: 200 },
        )) as unknown as typeof fetch

      const drafts = await extractChargesWithAi({
        settings: DEFAULT_AI_SETTINGS,
        rawText: 'THC 1150 x 2',
        fetchFn: mockFetch,
      })
      expect(drafts).toHaveLength(1)
      expect(drafts[0]?.canonicalId).toBe('origin_thc')
      expect(drafts[0]?.billedAmount).toBe(2300)
    })

    it('rejects non-JSON responses cleanly', () => {
      expect(() => parseAiExtractedJson('Sorry, I cannot read this image.')).toThrow()
    })
  })
})
