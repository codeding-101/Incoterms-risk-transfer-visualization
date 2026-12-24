import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'

describe('ChargeNormalizer bilingual freight jargon matching', () => {
  const normalizer = new ChargeNormalizer(DEFAULT_RULES_PACK.taxonomy)

  it('matches common English and Chinese freight charge aliases', () => {
    expect(normalizer.normalize('THC').canonicalId).toBe('origin_thc')
    expect(normalizer.normalize('起运港码头操作费（THC）').canonicalId).toBe('origin_thc')
    expect(normalizer.normalize('O-THC').canonicalId).toBe('origin_thc')
    expect(normalizer.normalize('ORC').canonicalId).toBe('origin_orc')
    expect(normalizer.normalize('  b/l fee  ').canonicalId).toBe('doc_fee')
    expect(normalizer.normalize('提单费').canonicalId).toBe('doc_fee')
    expect(normalizer.normalize('VGM称重申报费').canonicalId).toBe('vgm_fee')
    expect(normalizer.normalize('AMS申报费').canonicalId).toBe('ams_filing')
    expect(normalizer.normalize('CISF').canonicalId).toBe('dest_cisf')
    expect(normalizer.normalize('Demurrage').canonicalId).toBe('demurrage')
    expect(normalizer.normalize('滞箱费').canonicalId).toBe('detention')
  })

  it('prioritizes DTHC over THC and Import Customs Clearance over Export Customs Clearance', () => {
    expect(normalizer.normalize('DTHC').canonicalId).toBe('dest_thc')
    expect(normalizer.normalize('Destination THC').canonicalId).toBe('dest_thc')
    expect(normalizer.normalize('目的港码头操作费').canonicalId).toBe('dest_thc')
    expect(normalizer.normalize('Import Customs Clearance').canonicalId).toBe('import_customs')
    expect(normalizer.normalize('Export Customs Clearance').canonicalId).toBe('export_customs')
  })

  it('prioritizes Ocean Freight All-In over plain Ocean Freight', () => {
    expect(normalizer.normalize('Ocean Freight All-In').canonicalId).toBe('ocean_freight_all_in')
    expect(normalizer.normalize('全包海运费').canonicalId).toBe('ocean_freight_all_in')
    expect(normalizer.normalize('Ocean Freight').canonicalId).toBe('ocean_freight')
  })

  it('enforces ASCII word boundaries so short acronyms do not false-match unrelated words', () => {
    // "DROP OFF" contains "OF", must match container_drop_off, NOT ocean_freight
    expect(normalizer.normalize('Container Drop Off').canonicalId).toBe('container_drop_off')
    // "Document Fee" starts with "DOC", must match doc_fee, NOT dest_do_fee
    expect(normalizer.normalize('Document Fee').canonicalId).toBe('doc_fee')
    // Unrelated string containing "OF" inside "PROOF" must stay unrecognized
    expect(normalizer.normalize('Waterproof Wrapping Charge').canonicalId).toBeNull()
    expect(normalizer.normalize('Waterproof Wrapping Charge').confidence).toBe('unrecognized')
  })

  it('handles empty or whitespace-only charge names gracefully', () => {
    const res = normalizer.normalize('   ')
    expect(res.canonicalId).toBeNull()
    expect(res.stage).toBe('other')
    expect(res.confidence).toBe('unrecognized')
  })
})
