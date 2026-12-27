import type { CurrencyCode, TransportMode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { CURRENCY_DECIMALS, fromMinor, toMinor } from '@/domain/primitives/money'

export type SkuAllocationBasis =
  | 'by_cbm'
  | 'by_weight'
  | 'by_value'
  | 'by_hybrid_chargeable'

export interface SkuCostInput {
  id: string
  skuCode: string
  description: string
  units: number
  volumeCbm: number
  grossWeightKg: number
  /** Total FOB / ex-works value for all units of this SKU in settlement currency (major units). */
  fobValueMajor: number
}

export interface SkuAllocatedRow {
  id: string
  skuCode: string
  description: string
  units: number
  volumeCbm: number
  grossWeightKg: number
  fobValueMinor: number
  /** Effective basis quantity used to derive share (CBM, KG, Value, or Chargeable KG). */
  basisMetric: number
  /** Share in basis points (0..10000, sum = 10000). */
  shareBps: number
  allocatedBilledFreightMinor: number
  allocatedAuditedFreightMinor: number
  allocatedAuditSavingMinor: number
  auditedFreightPerUnitMinor: number | null
  fobUnitCostMinor: number | null
  landedUnitCostMinor: number | null
  freightToValuePct: number | null
}

export interface SkuBasisSpreadItem {
  basis: SkuAllocationBasis
  topSkuCode: string
  topSkuSharePct: number
  maxUnitFreightMinor: number
}

export interface SkuFreightAllocationReport {
  basis: SkuAllocationBasis
  transportMode: TransportMode
  currency: CurrencyCode
  shipmentRef: string
  totalBilledMinor: number
  totalAuditedPayableMinor: number
  totalSavingsMinor: number
  sumAllocatedAuditedMinor: number
  /** Strictly true via Hamilton Largest-Remainder BigInt allocation. */
  isZeroDriftBalanced: boolean
  fallbackUsed: boolean
  rows: SkuAllocatedRow[]
  basisSpread: SkuBasisSpreadItem[]
  evidenceStamp: AuditEvidenceStamp
}

/** Realistic 3-SKU container breakdown illustrating CBM vs KG vs Value vs Hybrid cost trade-offs. */
export const DEFAULT_DEMO_SKUS: SkuCostInput[] = [
  {
    id: 'sku-1',
    skuCode: 'VALVE-CI-200',
    description: 'Cast-Iron Industrial Valves / 铸铁工业阀门',
    units: 400,
    volumeCbm: 8.5,
    grossWeightKg: 6200,
    fobValueMajor: 160000,
  },
  {
    id: 'sku-2',
    skuCode: 'FOAM-INS-40',
    description: 'Thermal Insulation Panels / 保温泡沫板材',
    units: 1200,
    volumeCbm: 38.0,
    grossWeightKg: 1450,
    fobValueMajor: 85000,
  },
  {
    id: 'sku-3',
    skuCode: 'PLC-MOD-X9',
    description: 'Precision PLC Control Modules / 精密工控模块',
    units: 250,
    volumeCbm: 4.5,
    grossWeightKg: 680,
    fobValueMajor: 255000,
  },
]

const WEIGHT_SCALE = 1_000_000

/**
 * Exact BigInt Hamilton / Largest-Remainder integer distribution.
 * Guarantees `sum(result) === totalMinor` with zero rounding drift across any number of items.
 */
export function allocateMinorByWeights(totalMinor: number, rawWeights: number[]): number[] {
  const n = rawWeights.length
  if (n === 0) return []
  const intTotal = Math.round(totalMinor)
  if (intTotal === 0) return new Array(n).fill(0)

  const sign = intTotal < 0 ? -1 : 1
  const absTotal = BigInt(Math.abs(intTotal))

  let scaled = rawWeights.map((w) =>
    Number.isFinite(w) && w > 0 ? BigInt(Math.max(1, Math.round(w * WEIGHT_SCALE))) : 0n,
  )
  let sumW = scaled.reduce((acc, v) => acc + v, 0n)
  if (sumW === 0n) {
    scaled = new Array(n).fill(1n)
    sumW = BigInt(n)
  }

  const floors: bigint[] = new Array(n)
  const remainders: Array<{ idx: number; rem: bigint }> = []
  let allocated = 0n

  for (let i = 0; i < n; i++) {
    const num = absTotal * scaled[i]!
    const q = num / sumW
    const r = num % sumW
    floors[i] = q
    allocated += q
    remainders.push({ idx: i, rem: r })
  }

  let leftover = Number(absTotal - allocated)
  remainders.sort((a, b) => {
    if (b.rem !== a.rem) return b.rem > a.rem ? 1 : -1
    return a.idx - b.idx
  })

  for (let k = 0; k < leftover && k < n; k++) {
    const targetIdx = remainders[k]!.idx
    floors[targetIdx] = floors[targetIdx]! + 1n
  }

  return floors.map((v) => sign * Number(v))
}

function divHalfUpInt(numerator: number, denominator: number): number {
  if (!Number.isFinite(denominator) || denominator <= 0) return 0
  const scaledDenom = BigInt(Math.max(1, Math.round(denominator * 1000)))
  const scaledNum = BigInt(Math.abs(Math.round(numerator))) * 1000n
  const q = (scaledNum + scaledDenom / 2n) / scaledDenom
  return (numerator < 0 ? -1 : 1) * Number(q)
}

function getVolumetricFactor(mode: TransportMode): number {
  if (mode === 'AIR') return 166.67
  if (mode === 'EXPRESS') return 200
  return 1000 // Ocean FCL / LCL / Rail standard 1 CBM = 1,000 KG revenue ton
}

function computeBasisWeights(
  skus: SkuCostInput[],
  basis: SkuAllocationBasis,
  mode: TransportMode,
): { weights: number[]; fallbackUsed: boolean } {
  const factor = getVolumetricFactor(mode)
  const raw = skus.map((s) => {
    const cbm = Math.max(0, Number(s.volumeCbm) || 0)
    const kg = Math.max(0, Number(s.grossWeightKg) || 0)
    const val = Math.max(0, Number(s.fobValueMajor) || 0)
    if (basis === 'by_cbm') return cbm
    if (basis === 'by_weight') return kg
    if (basis === 'by_value') return val
    // Hybrid Chargeable Weight: max(actual KG, volumetric KG at mode ratio)
    return Math.max(kg, cbm * factor)
  })

  if (raw.some((v) => v > 0)) {
    return { weights: raw, fallbackUsed: false }
  }
  const unitFallback = skus.map((s) => Math.max(0, Number(s.units) || 0))
  return {
    weights: unitFallback.some((v) => v > 0) ? unitFallback : skus.map(() => 1),
    fallbackUsed: true,
  }
}

const ALL_BASES: SkuAllocationBasis[] = [
  'by_cbm',
  'by_weight',
  'by_value',
  'by_hybrid_chargeable',
]

/**
 * Allocates audited freight payables & audit savings across multiple SKUs with zero rounding drift
 * under IAS 2 / CAS 1 inventory costing rules.
 */
export function allocateFreightAcrossSkus(params: {
  skus: SkuCostInput[]
  basis: SkuAllocationBasis
  transportMode: TransportMode
  currency: CurrencyCode
  shipmentRef?: string
  totalBilledMinor: number
  totalAuditedPayableMinor: number
}): SkuFreightAllocationReport {
  const {
    skus,
    basis,
    transportMode,
    currency,
    totalBilledMinor,
    totalAuditedPayableMinor,
  } = params
  const shipmentRef = params.shipmentRef?.trim() || 'N/A'
  const totalSavingsMinor = Math.max(0, totalBilledMinor - totalAuditedPayableMinor)

  const { weights, fallbackUsed } = computeBasisWeights(skus, basis, transportMode)
  const sharesBps = allocateMinorByWeights(10000, weights)
  const allocatedBilled = allocateMinorByWeights(totalBilledMinor, weights)
  const allocatedAudited = allocateMinorByWeights(totalAuditedPayableMinor, weights)

  const rows: SkuAllocatedRow[] = skus.map((sku, idx) => {
    const units = Math.max(0, Number(sku.units) || 0)
    const fobMinor = toMinor(Math.max(0, Number(sku.fobValueMajor) || 0), currency)
    const billedMinor = allocatedBilled[idx] ?? 0
    const auditedMinor = allocatedAudited[idx] ?? 0
    const savingMinor = billedMinor - auditedMinor

    const auditedPerUnit = units > 0 ? divHalfUpInt(auditedMinor, units) : null
    const fobPerUnit = units > 0 && fobMinor > 0 ? divHalfUpInt(fobMinor, units) : null
    const landedPerUnit =
      auditedPerUnit !== null && fobPerUnit !== null ? fobPerUnit + auditedPerUnit : null
    const freightToValuePct =
      fobMinor > 0 ? Number(((auditedMinor / fobMinor) * 100).toFixed(2)) : null

    return {
      id: sku.id,
      skuCode: sku.skuCode.trim() || `SKU-${idx + 1}`,
      description: sku.description.trim(),
      units,
      volumeCbm: Math.max(0, Number(sku.volumeCbm) || 0),
      grossWeightKg: Math.max(0, Number(sku.grossWeightKg) || 0),
      fobValueMinor: fobMinor,
      basisMetric: Number((weights[idx] ?? 0).toFixed(2)),
      shareBps: sharesBps[idx] ?? 0,
      allocatedBilledFreightMinor: billedMinor,
      allocatedAuditedFreightMinor: auditedMinor,
      allocatedAuditSavingMinor: savingMinor,
      auditedFreightPerUnitMinor: auditedPerUnit,
      fobUnitCostMinor: fobPerUnit,
      landedUnitCostMinor: landedPerUnit,
      freightToValuePct,
    }
  })

  const sumAllocatedAuditedMinor = rows.reduce(
    (sum, r) => sum + r.allocatedAuditedFreightMinor,
    0,
  )

  // Compute cross-basis sensitivity spread so buyers see how CBM/Weight/Value/Hybrid changes SKU cost
  const basisSpread: SkuBasisSpreadItem[] = ALL_BASES.map((b) => {
    const { weights: bWeights } = computeBasisWeights(skus, b, transportMode)
    const bShares = allocateMinorByWeights(10000, bWeights)
    const bAudited = allocateMinorByWeights(totalAuditedPayableMinor, bWeights)
    let topIdx = 0
    let maxUnitMinor = 0
    for (let i = 0; i < skus.length; i++) {
      if ((bShares[i] ?? 0) > (bShares[topIdx] ?? 0)) topIdx = i
      const u = Math.max(0, Number(skus[i]!.units) || 0)
      if (u > 0) {
        const unitCost = divHalfUpInt(bAudited[i] ?? 0, u)
        if (unitCost > maxUnitMinor) maxUnitMinor = unitCost
      }
    }
    return {
      basis: b,
      topSkuCode: skus[topIdx]?.skuCode.trim() || 'N/A',
      topSkuSharePct: Number((((bShares[topIdx] ?? 0) / 100)).toFixed(2)),
      maxUnitFreightMinor: maxUnitMinor,
    }
  })

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'sku_freight_allocation',
    shipmentRef,
    basis,
    transportMode,
    currency,
    totalAuditedPayableMinor,
    rows: rows.map((r) => `${r.skuCode}:${r.allocatedAuditedFreightMinor}:${r.shareBps}`),
  })

  return {
    basis,
    transportMode,
    currency,
    shipmentRef,
    totalBilledMinor,
    totalAuditedPayableMinor,
    totalSavingsMinor,
    sumAllocatedAuditedMinor,
    isZeroDriftBalanced:
      skus.length === 0
        ? totalAuditedPayableMinor === 0
        : sumAllocatedAuditedMinor === totalAuditedPayableMinor,
    fallbackUsed,
    rows,
    basisSpread,
    evidenceStamp,
  }
}

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

/**
 * Serializes a zero-drift Multi-SKU Landed Freight Allocation report into UTF-8 BOM ERP CSV.
 */
export function serializeSkuAllocationToCsv(
  report: SkuFreightAllocationReport,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const ccy = report.currency
  const dec = CURRENCY_DECIMALS[ccy]
  const header = isZh
    ? [
        '提单/参考号',
        '分摊基准',
        'SKU 编码',
        '品名描述',
        '数量(件)',
        '体积(CBM)',
        '毛重(KG)',
        `FOB总货值(${ccy})`,
        '分摊占比(%)',
        `审定分摊运费(${ccy})`,
        `审计核减节省(${ccy})`,
        `单件分摊运费(${ccy})`,
        `单件落地成本(${ccy})`,
        '运费占货值(%)',
        'SHA-256 存证',
      ]
    : [
        'Shipment Ref',
        'Allocation Basis',
        'SKU Code',
        'Description',
        'Units',
        'Volume (CBM)',
        'Gross Weight (KG)',
        `FOB Value (${ccy})`,
        'Share (%)',
        `Audited Freight (${ccy})`,
        `Audit Savings (${ccy})`,
        `Freight / Unit (${ccy})`,
        `Landed Unit Cost (${ccy})`,
        'Freight / FOB (%)',
        'SHA-256 Digest',
      ]

  const rows: string[][] = [header]
  for (const r of report.rows) {
    rows.push([
      report.shipmentRef,
      report.basis,
      r.skuCode,
      r.description,
      String(r.units),
      r.volumeCbm.toFixed(2),
      r.grossWeightKg.toFixed(2),
      fromMinor(r.fobValueMinor, ccy).toFixed(dec),
      (r.shareBps / 100).toFixed(2),
      fromMinor(r.allocatedAuditedFreightMinor, ccy).toFixed(dec),
      fromMinor(r.allocatedAuditSavingMinor, ccy).toFixed(dec),
      r.auditedFreightPerUnitMinor !== null
        ? fromMinor(r.auditedFreightPerUnitMinor, ccy).toFixed(dec)
        : '',
      r.landedUnitCostMinor !== null
        ? fromMinor(r.landedUnitCostMinor, ccy).toFixed(dec)
        : '',
      r.freightToValuePct !== null ? r.freightToValuePct.toFixed(2) : '',
      report.evidenceStamp.shortCode,
    ])
  }

  return `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}`
}
