import { describe, expect, it } from 'vitest'
import { draftsToBillItems, draftsToQuoteItems, parseFreightText } from '@/importers/textParser'

describe('parseFreightText local WeChat / Email / Excel clipboard parser', () => {
  it('parses multi-line WeChat forwarder quotes with FX rates, units, and multipliers', () => {
    const raw = `
      Ocean Freight All-In USD 2,400 x3 @7.45
      THC 1150 RMB/柜 x3
      DOC 500元/票
      AMS $35/BL x3 汇率7.45
    `
    const drafts = parseFreightText(raw, {
      defaultCurrency: 'CNY',
      shipment: { transportMode: 'FCL', containerCount: 3, blCount: 1 },
    })

    expect(drafts).toHaveLength(4)

    expect(drafts[0]).toMatchObject({
      canonicalId: 'ocean_freight_all_in',
      currency: 'USD',
      unitPrice: 2400,
      quantity: 3,
      billedAmount: 7200,
      billedFxRate: 7.45,
    })

    expect(drafts[1]).toMatchObject({
      canonicalId: 'origin_thc',
      currency: 'CNY',
      unitPrice: 1150,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 3450,
    })

    expect(drafts[2]).toMatchObject({
      canonicalId: 'doc_fee',
      currency: 'CNY',
      unitPrice: 500,
      quantity: 1,
      unit: 'per_bl',
      billedAmount: 500,
    })

    expect(drafts[3]).toMatchObject({
      canonicalId: 'ams_filing',
      currency: 'USD',
      unitPrice: 35,
      quantity: 3,
      unit: 'per_bl',
      billedAmount: 105,
      billedFxRate: 7.45,
    })
  })

  it('parses single-line comma-separated WeChat quotes without breaking thousands commas', () => {
    const raw = '40HQ 盐田-LA: O/F USD2,450, THC 1,150, DOC 500, VGM 150, AMS 35刀'
    const drafts = parseFreightText(raw, {
      defaultCurrency: 'CNY',
      shipment: { transportMode: 'FCL', containerCount: 2, blCount: 1 },
    })

    expect(drafts).toHaveLength(5)
    expect(drafts[0]?.unitPrice).toBe(2450)
    expect(drafts[0]?.currency).toBe('USD')
    expect(drafts[0]?.quantity).toBe(2) // inferred per_container -> containerCount
    expect(drafts[1]?.unitPrice).toBe(1150)
    expect(drafts[2]?.quantity).toBe(1) // inferred per_bl -> blCount
    expect(drafts[4]?.currency).toBe('USD')
    expect(drafts[4]?.unitPrice).toBe(35)
  })

  it('parses tab-separated Excel/WPS clipboard rows and skips header lines', () => {
    const tsv = [
      '费用项目\t币种\t单价\t数量\t金额\t汇率',
      'Ocean Freight\tUSD\t2400\t3\t7200\t7.45',
      'THC\tCNY\t1150\t3\t3600\t1',
      'DOC 文件费\tCNY\t500\t1\t500',
    ].join('\n')

    const drafts = parseFreightText(tsv, {
      defaultCurrency: 'CNY',
      shipment: { transportMode: 'FCL', containerCount: 3, blCount: 1, settlementCurrency: 'CNY' },
    })

    expect(drafts).toHaveLength(3)
    expect(drafts[0]).toMatchObject({
      canonicalId: 'ocean_freight',
      currency: 'USD',
      unitPrice: 2400,
      quantity: 3,
      billedAmount: 7200,
      billedFxRate: 7.45,
    })
    // Preserves intentional invoice arithmetic mismatch (1150 * 3 = 3450 vs billed 3600) so R1 catches it!
    expect(drafts[1]?.billedAmount).toBe(3600)
    expect(drafts[2]?.canonicalId).toBe('doc_fee')
  })

  it('preserves explicit "= total" mismatches on free-form lines so R1 arithmetic rule catches them', () => {
    const raw = 'Customs Exam Fee $325 x1 = $425'
    const drafts = parseFreightText(raw, { defaultCurrency: 'USD' })
    expect(drafts).toHaveLength(1)
    expect(drafts[0]?.unitPrice).toBe(325)
    expect(drafts[0]?.billedAmount).toBe(425)
  })

  it('infers LCL volumeCbm quantities for CBM-billed charges', () => {
    const raw = '拼箱费 CFS ¥780/CBM\n入仓费 ¥260/方'
    const drafts = parseFreightText(raw, {
      defaultCurrency: 'CNY',
      shipment: { transportMode: 'LCL', volumeCbm: 6.5, blCount: 1 },
    })
    expect(drafts).toHaveLength(2)
    expect(drafts[0]?.quantity).toBe(6.5)
    expect(drafts[0]?.billedAmount).toBe(5070)
    expect(drafts[1]?.quantity).toBe(6.5)
    expect(drafts[1]?.billedAmount).toBe(1690)
  })

  it('converts parsed drafts cleanly into BillLineItem[] and QuoteBaselineItem[]', () => {
    const drafts = parseFreightText('THC 1150 x2, DOC 450/BL')
    const bills = draftsToBillItems(drafts)
    const quotes = draftsToQuoteItems(drafts)
    expect(bills).toHaveLength(2)
    expect(quotes).toHaveLength(2)
    expect(bills[0]?.billedAmount).toBe(2300)
    expect(quotes[1]?.unitPrice).toBe(450)
  })
})
