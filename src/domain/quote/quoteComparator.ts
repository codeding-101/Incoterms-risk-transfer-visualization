import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import {
  computeFxMarkupBps,
  convertMinorCurrency,
  multiplyMinorByQuantity,
  toMinor,
} from '@/domain/primitives/money'
import type { QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'

export interface ForwarderQuoteOffer {
  id: string
  forwarderName: string
  /** Optional custom FX rate quoted by this forwarder (e.g. { USD: 7.45 }). Falls back to benchmarkFxRates. */
  quotedFxRates?: Partial<Record<CurrencyCode, number>>
  transitDays?: number
  freeTimeDays?: number
  notes?: string
  items: QuoteBaselineItem[]
}

export interface OmittedChargeEstimate {
  canonicalId: string
  nameZh: string
  nameEn: string
  estimatedSettlementMinor: number
  source: 'port_benchmark' | 'peer_median'
}

export interface EvaluatedQuoteOffer {
  offerId: string
  forwarderName: string
  transitDays?: number
  freeTimeDays?: number
  notes?: string
  /** Surface total in settlementCurrency (using this forwarder's quoted FX or benchmark FX). */
  quotedTotalMinor: number
  /** Extra hidden cost caused solely by this forwarder's inflated settlement FX vs benchmark FX. */
  fxMarkupExtraMinor: number
  /** Estimated cost of mandatory origin charges omitted from this quote. */
  estimatedOmissionsMinor: number
  /** True apples-to-apples estimated landed cost = quotedTotalMinor + estimatedOmissionsMinor. */
  trueLandedTotalMinor: number
  omittedCharges: OmittedChargeEstimate[]
  /** Settlement amount grouped by canonicalId (or raw key for unrecognized items). */
  bucketAmountsMinor: Record<string, number>
  /** Rank by surface quote (1 = lowest surface quote). */
  surfaceRank: number
  /** Rank by true landed cost (1 = true cheapest winner). */
  trueRank: number
  /** True when a forwarder looks cheapest on surface quote but loses rank due to omitted fees / FX markup. */
  isLowBallBait: boolean
  items: QuoteBaselineItem[]
}

export interface ComparisonMatrixRow {
  rowKey: string
  canonicalId: string | null
  labelZh: string
  labelEn: string
  isMandatory: boolean
  /** Amount per offerId in settlementCurrency minor units; null means omitted by that forwarder. */
  byOfferMinor: Record<string, number | null>
  /** If an offer omitted a mandatory charge, its estimated fill-in amount. */
  omittedEstimateByOfferMinor: Record<string, number>
}

export interface QuoteComparisonResult {
  settlementCurrency: CurrencyCode
  offers: EvaluatedQuoteOffer[]
  winnerOfferId: string | null
  spreadMinor: number
  matrixRows: ComparisonMatrixRow[]
}

function resolveOfferQty(item: QuoteBaselineItem, shipment: ShipmentContext): number {
  if (item.quantity !== undefined && item.quantity > 0) return item.quantity
  if (item.unit === 'per_container') return Math.max(1, shipment.containerCount)
  if (item.unit === 'per_cbm') return Math.max(1, shipment.volumeCbm ?? 1)
  if (item.unit === 'per_kg') {
    const gross = shipment.actualGrossWeightKg ?? 0
    const defaultRatio = shipment.transportMode === 'EXPRESS' ? 200 : 167
    const volKg = (shipment.volumeCbm ?? 0) * (shipment.volumetricRatioKgPerCbm ?? defaultRatio)
    const cw = Math.ceil(Math.max(gross, volKg, 1) * 2) / 2
    return cw
  }
  if (item.unit === 'per_bl') return Math.max(1, shipment.blCount)
  return 1
}

function getMandatoryChargeIds(shipment: ShipmentContext): string[] {
  const mandatory: string[] = []
  if (shipment.transportMode === 'LCL') {
    mandatory.push('lcl_cfs_origin', 'doc_fee')
  } else if (shipment.transportMode === 'AIR') {
    mandatory.push('air_awb_fee', 'export_customs')
  } else if (shipment.transportMode === 'EXPRESS') {
    mandatory.push('air_fsc', 'export_customs')
  } else if (shipment.transportMode === 'RAIL') {
    mandatory.push('rail_smgs_waybill', 'export_customs')
  } else if (shipment.transportMode === 'FCL') {
    mandatory.push('origin_thc', 'doc_fee', 'seal_fee', 'vgm_fee')
  }
  return mandatory
}

/**
 * Normalizes 2–4 heterogeneous forwarder quotes into a single settlement currency,
 * exposes hidden FX markups and omitted mandatory origin charges, and ranks true landed cost.
 */
export function compareForwarderQuotes(params: {
  shipment: ShipmentContext
  offers: ForwarderQuoteOffer[]
  rulesPack?: RulesPack
}): QuoteComparisonResult {
  const { shipment, offers } = params
  const rulesPack = params.rulesPack ?? DEFAULT_RULES_PACK
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const { settlementCurrency, benchmarkFxRates } = shipment

  const taxonomyById = new Map(rulesPack.taxonomy.charges.map((c) => [c.id, c]))
  const portEntry = shipment.originPortCode
    ? rulesPack.portBenchmarks.ports[shipment.originPortCode]
    : undefined
  const sizeBucket = shipment.transportMode === 'LCL' ? 'LCL' : (shipment.containerSize ?? '40HQ')
  const portBenchmarks = portEntry?.benchmarks[sizeBucket] ?? portEntry?.benchmarks['40HQ']

  const mandatoryIds = getMandatoryChargeIds(shipment)
  const allRowMeta = new Map<
    string,
    { canonicalId: string | null; labelZh: string; labelEn: string }
  >()

  // Pass 1: Normalize each offer's line items and compute surface totals + FX markup
  const interim = offers.map((offer) => {
    const bucketAmountsMinor: Record<string, number> = {}
    const presentCanonicalIds = new Set<string>()
    let quotedTotalMinor = 0
    let fxMarkupExtraMinor = 0

    for (const item of offer.items) {
      const norm = normalizer.normalize(item.rawName)
      const qty = resolveOfferQty(item, shipment)
      const origMinor = multiplyMinorByQuantity(toMinor(item.unitPrice, item.currency), qty)

      const benchFx = item.currency === settlementCurrency ? 1 : (benchmarkFxRates[item.currency] ?? 1)
      const offerFx =
        item.currency === settlementCurrency
          ? 1
          : (offer.quotedFxRates?.[item.currency] ?? benchFx)

      const settleAtOfferFx = convertMinorCurrency(origMinor, item.currency, settlementCurrency, offerFx)
      const settleAtBenchFx = convertMinorCurrency(origMinor, item.currency, settlementCurrency, benchFx)

      if (item.currency !== settlementCurrency && offerFx > benchFx && benchFx > 0) {
        const bps = computeFxMarkupBps(offerFx, benchFx)
        if (bps > 0) {
          fxMarkupExtraMinor += Math.max(0, settleAtOfferFx - settleAtBenchFx)
        }
      }

      quotedTotalMinor += settleAtOfferFx

      // Unify Ocean Freight & All-In, THC & ORC, Air AWB & DOC, Rail SMGS & DOC, Express & Air Freight under apples-to-apples rows
      const rowKey =
        norm.canonicalId === 'ocean_freight_all_in'
          ? 'ocean_freight'
          : norm.canonicalId === 'origin_orc'
            ? 'origin_thc'
            : shipment.transportMode === 'AIR' && norm.canonicalId === 'doc_fee'
              ? 'air_awb_fee'
              : shipment.transportMode === 'RAIL' && norm.canonicalId === 'doc_fee'
                ? 'rail_smgs_waybill'
                : shipment.transportMode === 'EXPRESS' && norm.canonicalId === 'air_freight'
                  ? 'express_freight'
                  : (norm.canonicalId ?? `custom::${item.rawName.trim().toLowerCase()}`)

      if (norm.canonicalId) {
        presentCanonicalIds.add(norm.canonicalId)
        if (norm.canonicalId === 'origin_orc') presentCanonicalIds.add('origin_thc')
        if (norm.canonicalId === 'ocean_freight_all_in') presentCanonicalIds.add('ocean_freight')
        if (shipment.transportMode === 'AIR' && norm.canonicalId === 'doc_fee') {
          presentCanonicalIds.add('air_awb_fee')
        }
        if (shipment.transportMode === 'RAIL' && norm.canonicalId === 'doc_fee') {
          presentCanonicalIds.add('rail_smgs_waybill')
        }
        if (shipment.transportMode === 'EXPRESS' && norm.canonicalId === 'air_freight') {
          presentCanonicalIds.add('express_freight')
        }
      }

      bucketAmountsMinor[rowKey] = (bucketAmountsMinor[rowKey] ?? 0) + settleAtOfferFx

      if (!allRowMeta.has(rowKey)) {
        const entry = taxonomyById.get(rowKey)
        allRowMeta.set(rowKey, {
          canonicalId: entry ? entry.id : norm.canonicalId,
          labelZh:
            rowKey === 'ocean_freight'
              ? '主海运费 (含 All-In)'
              : rowKey === 'origin_thc'
                ? '起运港码头费 (THC/ORC)'
                : (entry?.nameZh ?? item.rawName),
          labelEn:
            rowKey === 'ocean_freight'
              ? 'Ocean Freight (incl. All-In)'
              : rowKey === 'origin_thc'
                ? 'Origin THC / ORC'
                : (entry?.nameEn ?? item.rawName),
        })
      }
    }

    return {
      offer,
      bucketAmountsMinor,
      presentCanonicalIds,
      quotedTotalMinor,
      fxMarkupExtraMinor,
    }
  })

  // Compute peer median per canonical row as fallback if port benchmark is absent
  const peerMedianMinor = (rowKey: string): number => {
    const vals = interim
      .map((x) => x.bucketAmountsMinor[rowKey])
      .filter((v): v is number => v !== undefined && v > 0)
      .sort((a, b) => a - b)
    if (vals.length === 0) return 0
    return vals[Math.floor(vals.length / 2)]!
  }

  // Pass 2: Estimate omitted mandatory charges per offer
  const evaluated: EvaluatedQuoteOffer[] = interim.map((entry) => {
    const omittedCharges: OmittedChargeEstimate[] = []
    let estimatedOmissionsMinor = 0

    for (const mandatoryId of mandatoryIds) {
      if (entry.presentCanonicalIds.has(mandatoryId)) continue

      // Only flag omission if either the port benchmark defines it OR at least one competing offer included it
      const bench = portBenchmarks?.[mandatoryId]
      const peerVal = peerMedianMinor(mandatoryId)
      let estMinor = 0
      let source: 'port_benchmark' | 'peer_median' = 'port_benchmark'

      if (bench) {
        const unitQty =
          bench.unit === 'per_container'
            ? Math.max(1, shipment.containerCount)
            : bench.unit === 'per_cbm'
              ? Math.max(1, shipment.volumeCbm ?? 1)
              : Math.max(1, shipment.blCount)
        const origMinor = multiplyMinorByQuantity(toMinor(bench.typical, bench.currency), unitQty)
        const fx =
          bench.currency === settlementCurrency ? 1 : (benchmarkFxRates[bench.currency] ?? 1)
        estMinor = convertMinorCurrency(origMinor, bench.currency, settlementCurrency, fx)
        source = 'port_benchmark'
      } else if (peerVal > 0) {
        estMinor = peerVal
        source = 'peer_median'
      }

      if (estMinor > 0) {
        const tax = taxonomyById.get(mandatoryId)
        omittedCharges.push({
          canonicalId: mandatoryId,
          nameZh: tax?.nameZh ?? mandatoryId,
          nameEn: tax?.nameEn ?? mandatoryId,
          estimatedSettlementMinor: estMinor,
          source,
        })
        estimatedOmissionsMinor += estMinor

        if (!allRowMeta.has(mandatoryId)) {
          allRowMeta.set(mandatoryId, {
            canonicalId: mandatoryId,
            labelZh: tax?.nameZh ?? mandatoryId,
            labelEn: tax?.nameEn ?? mandatoryId,
          })
        }
      }
    }

    return {
      offerId: entry.offer.id,
      forwarderName: entry.offer.forwarderName,
      transitDays: entry.offer.transitDays,
      freeTimeDays: entry.offer.freeTimeDays,
      notes: entry.offer.notes,
      quotedTotalMinor: entry.quotedTotalMinor,
      fxMarkupExtraMinor: entry.fxMarkupExtraMinor,
      estimatedOmissionsMinor,
      trueLandedTotalMinor: entry.quotedTotalMinor + estimatedOmissionsMinor,
      omittedCharges,
      bucketAmountsMinor: entry.bucketAmountsMinor,
      surfaceRank: 1,
      trueRank: 1,
      isLowBallBait: false,
      items: entry.offer.items,
    }
  })

  // Pass 3: Compute surface rank vs true landed rank & detect Low-Ball Bait traps
  const bySurface = [...evaluated].sort((a, b) => a.quotedTotalMinor - b.quotedTotalMinor)
  bySurface.forEach((o, i) => {
    o.surfaceRank = i + 1
  })

  const byTrue = [...evaluated].sort((a, b) => a.trueLandedTotalMinor - b.trueLandedTotalMinor)
  byTrue.forEach((o, i) => {
    o.trueRank = i + 1
    o.isLowBallBait =
      o.surfaceRank === 1 &&
      o.trueRank > 1 &&
      (o.estimatedOmissionsMinor > 0 || o.fxMarkupExtraMinor > 0)
  })

  // Pass 4: Build side-by-side matrix rows (sorted with main carriage first, then mandatory, then surcharges)
  const mandatorySet = new Set(mandatoryIds)
  const rowPriority = (key: string): number => {
    if (key === 'ocean_freight' || key === 'air_freight') return 0
    if (key === 'origin_thc') return 1
    if (key === 'doc_fee') return 2
    if (mandatorySet.has(key)) return 3
    return 4
  }

  const matrixRows: ComparisonMatrixRow[] = [...allRowMeta.entries()]
    .sort(([kA], [kB]) => rowPriority(kA) - rowPriority(kB))
    .map(([rowKey, meta]) => {
      const byOfferMinor: Record<string, number | null> = {}
      const omittedEstimateByOfferMinor: Record<string, number> = {}

      for (const offer of evaluated) {
        const val = offer.bucketAmountsMinor[rowKey]
        byOfferMinor[offer.offerId] = val !== undefined ? val : null
        const omitted = offer.omittedCharges.find((o) => o.canonicalId === rowKey)
        if (omitted) {
          omittedEstimateByOfferMinor[offer.offerId] = omitted.estimatedSettlementMinor
        }
      }

      return {
        rowKey,
        canonicalId: meta.canonicalId,
        labelZh: meta.labelZh,
        labelEn: meta.labelEn,
        isMandatory: mandatorySet.has(rowKey),
        byOfferMinor,
        omittedEstimateByOfferMinor,
      }
    })

  const winner = byTrue[0] ?? null
  const mostExpensive = byTrue[byTrue.length - 1] ?? null
  const spreadMinor =
    winner && mostExpensive ? mostExpensive.trueLandedTotalMinor - winner.trueLandedTotalMinor : 0

  return {
    settlementCurrency,
    offers: byTrue,
    winnerOfferId: winner?.offerId ?? null,
    spreadMinor,
    matrixRows,
  }
}
