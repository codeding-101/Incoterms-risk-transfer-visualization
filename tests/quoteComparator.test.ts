import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { compareForwarderQuotes } from '@/domain/quote/quoteComparator'
import { QUOTE_COMPARE_DEMO } from '@/demos/quoteCompareDemo'

describe('Phase 8: Forwarder Quote Comparator PK & Expanded Global Rule Packs', () => {
  it('exposes Low-Ball Bait offer B and crowns Honest All-In offer A as #1 true lowest landed cost', () => {
    const res = compareForwarderQuotes({
      shipment: QUOTE_COMPARE_DEMO.shipment,
      offers: QUOTE_COMPARE_DEMO.offers,
    })

    expect(res.offers).toHaveLength(3)
    expect(res.winnerOfferId).toBe('offer-a')

    const offerA = res.offers.find((o) => o.offerId === 'offer-a')!
    const offerB = res.offers.find((o) => o.offerId === 'offer-b')!
    const offerC = res.offers.find((o) => o.offerId === 'offer-c')!

    // Offer B looks cheaper on surface quote than A, OR loses after omitted THC/Seal/VGM + 7.50 FX markup!
    expect(offerA.trueRank).toBe(1)
    expect(offerA.omittedCharges).toHaveLength(0)

    expect(offerB.omittedCharges.length).toBeGreaterThanOrEqual(3) // omitted THC, Seal, VGM
    expect(offerB.estimatedOmissionsMinor).toBeGreaterThan(200000) // > 2,000 CNY omitted fees
    expect(offerB.fxMarkupExtraMinor).toBeGreaterThan(150000) // > 1,500 CNY hidden FX markup
    expect(offerB.trueLandedTotalMinor).toBeGreaterThan(offerA.trueLandedTotalMinor)
    expect(offerB.isLowBallBait).toBe(true)

    expect(offerC.trueLandedTotalMinor).toBeGreaterThan(offerA.trueLandedTotalMinor)
    // Exact deterministic spread: Offer C (41,005.75 CNY) - Offer A (39,448.50 CNY) = 1,557.25 CNY
    expect(offerA.trueLandedTotalMinor).toBe(3944850)
    expect(offerB.quotedTotalMinor).toBe(3785000)
    expect(offerB.trueLandedTotalMinor).toBe(4041000)
    expect(offerC.trueLandedTotalMinor).toBe(4100575)
    expect(res.spreadMinor).toBe(155725)
  })

  it('handles LCL peer-median fallback when origin port has no benchmark pack and unifies ORC/THC', () => {
    const res = compareForwarderQuotes({
      shipment: {
        ...QUOTE_COMPARE_DEMO.shipment,
        transportMode: 'LCL',
        volumeCbm: 4,
        originPortCode: 'ZZUNK', // unknown port -> forces peer_median fallback
      },
      offers: [
        {
          id: 'lcl-a',
          forwarderName: 'LCL Full',
          items: [
            { id: 'la-1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 30, unit: 'per_cbm' },
            { id: 'la-2', rawName: 'CFS 拼箱费', currency: 'CNY', unitPrice: 120, unit: 'per_cbm' },
            { id: 'la-3', rawName: 'DOC', currency: 'CNY', unitPrice: 300, unit: 'per_bl' },
          ],
        },
        {
          id: 'lcl-b',
          forwarderName: 'LCL Omitting CFS',
          items: [
            { id: 'lb-1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 25, unit: 'per_cbm' },
            { id: 'lb-2', rawName: 'DOC', currency: 'CNY', unitPrice: 300, unit: 'per_bl' },
          ],
        },
      ],
    })

    const lclB = res.offers.find((o) => o.offerId === 'lcl-b')!
    expect(lclB.omittedCharges).toHaveLength(1)
    expect(lclB.omittedCharges[0]?.source).toBe('peer_median')
    expect(lclB.omittedCharges[0]?.estimatedSettlementMinor).toBe(48000) // 120 CNY * 4 CBM
  })

  it('normalizes Southeast Asia USD port benchmarks (Ho Chi Minh VNSGN) into CNY comparison accurately', () => {
    const res = compareForwarderQuotes({
      shipment: {
        ...QUOTE_COMPARE_DEMO.shipment,
        originPortCode: 'VNSGN',
        containerCount: 1,
      },
      offers: [
        {
          id: 'vn-1',
          forwarderName: 'Vietnam Direct',
          items: [
            { id: 'v1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 1800, quantity: 1, unit: 'per_container' },
          ],
        },
        {
          id: 'vn-2',
          forwarderName: 'Vietnam All-In Local',
          items: [
            { id: 'v2', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 1900, quantity: 1, unit: 'per_container' },
            { id: 'v3', rawName: 'THC', currency: 'USD', unitPrice: 205, quantity: 1, unit: 'per_container' },
            { id: 'v4', rawName: 'DOC', currency: 'USD', unitPrice: 45, quantity: 1, unit: 'per_bl' },
            { id: 'v5', rawName: 'Seal', currency: 'USD', unitPrice: 10, quantity: 1, unit: 'per_container' },
            { id: 'v6', rawName: 'VGM', currency: 'USD', unitPrice: 15, quantity: 1, unit: 'per_container' },
          ],
        },
      ],
    })

    const vn1 = res.offers.find((o) => o.offerId === 'vn-1')!
    // Vietnam VNSGN typical mandatory fees = 205 + 45 + 10 + 15 = $275 -> $275 * 7.15 = 1966.25 CNY
    expect(vn1.estimatedOmissionsMinor).toBe(196625)
    expect(vn1.isLowBallBait).toBe(false) // vn-1 is still cheaper by $100 even after adding $275 omissions
    expect(res.winnerOfferId).toBe('vn-1')
  })

  it('verifies expanded rule packs contain all 13 APAC origin ports and at least 10 global D&D templates', () => {
    const originPortCodes = Object.entries(DEFAULT_RULES_PACK.portBenchmarks.ports)
      .filter(([, p]) => p.role !== 'destination')
      .map(([code]) => code)
    expect(originPortCodes).toHaveLength(13)
    expect(originPortCodes).toEqual(
      expect.arrayContaining(['VNSGN', 'VNHPH', 'MYPKG', 'THLCH', 'HKHKG', 'TWKHH']),
    )

    expect(DEFAULT_RULES_PACK.ddTariffs.templates.length).toBeGreaterThanOrEqual(10)
    const ddPorts = DEFAULT_RULES_PACK.ddTariffs.templates.map((t) => t.portCode)
    expect(ddPorts).toEqual(
      expect.arrayContaining(['USSAV', 'GBFXT', 'BEANR', 'SGSIN', 'AUMEL']),
    )
  })
})
