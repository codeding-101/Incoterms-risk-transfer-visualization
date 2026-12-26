export interface CargoPackingLine {
  id: string
  label: string
  lengthCm: number
  widthCm: number
  heightCm: number
  unitWeightKg: number
  quantity: number
}

export interface ContainerFitAdvice {
  recommendedMode: 'LCL' | '20GP' | '40GP' | '40HQ' | 'MULTI_40HQ'
  containerCount: number
  utilizationPct: number
  lclToFclTip: boolean
  adviceZh: string
  adviceEn: string
}

export interface CargoPackingMetrics {
  totalPieces: number
  totalVolumeCbm: number
  totalGrossWeightKg: number
  /** IATA Air Cargo 1:167 (÷6000) volumetric weight in KG (rounded up to 0.5 kg). */
  iataVolumetricKg: number
  /** International Express 1:200 (÷5000) volumetric weight in KG (rounded up to 0.5 kg). */
  expressVolumetricKg: number
  /** Standard IATA Air Chargeable Weight (max(gross, iataVol), rounded up to 0.5 kg). */
  airChargeableIataKg: number
  /** Express Courier Chargeable Weight (max(gross, expressVol), rounded up to 0.5 kg). */
  airChargeableExpressKg: number
  /** Hidden extra chargeable KG if a forwarder sneaks ÷5000 instead of IATA ÷6000. */
  expressDivisorExtraKg: number
  /** Standard LCL Revenue Ton (W/M) based on configured kgPerCbm ratio (default 1000 kg/CBM). */
  lclChargeableRt: number
  /** True when volumetric weight/volume exceeds actual gross weight. */
  isVolumetricCargo: boolean
  containerFit: ContainerFitAdvice
}

const USABLE_20GP_CBM = 28
const USABLE_20GP_KG = 21500
const USABLE_40GP_CBM = 58
const USABLE_40GP_KG = 26000
const USABLE_40HQ_CBM = 68
const USABLE_40HQ_KG = 26000

function ceilHalfKg(kg: number): number {
  if (kg <= 0) return 0
  return Math.ceil(kg * 2 - 1e-9) / 2
}

function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(val * factor) / factor
}

/**
 * Pure deterministic international cargo packing, CBM, IATA/Express volumetric weight,
 * LCL W/M revenue-ton, and FCL container-fit calculator.
 */
export function computeCargoPackingMetrics(
  lines: CargoPackingLine[],
  options?: { lclRatioKgPerCbm?: number },
): CargoPackingMetrics {
  const lclRatio = options?.lclRatioKgPerCbm && options.lclRatioKgPerCbm > 0 ? options.lclRatioKgPerCbm : 1000

  let totalPieces = 0
  let totalVolumeCbmRaw = 0
  let totalGrossKgRaw = 0

  for (const line of lines) {
    const qty = Math.max(0, Math.trunc(Number(line.quantity) || 0))
    const l = Math.max(0, Number(line.lengthCm) || 0)
    const w = Math.max(0, Number(line.widthCm) || 0)
    const h = Math.max(0, Number(line.heightCm) || 0)
    const wt = Math.max(0, Number(line.unitWeightKg) || 0)

    totalPieces += qty
    totalVolumeCbmRaw += ((l * w * h) / 1_000_000) * qty
    totalGrossKgRaw += wt * qty
  }

  const totalVolumeCbm = roundTo(totalVolumeCbmRaw, 3)
  const totalGrossWeightKg = roundTo(totalGrossKgRaw, 2)

  // IATA ÷6000 = 1000/6 = 166.6667 kg/CBM; industry convention also accepts 167 kg/CBM
  const iataVolumetricKg = ceilHalfKg(totalVolumeCbmRaw * (1_000_000 / 6000))
  const expressVolumetricKg = ceilHalfKg(totalVolumeCbmRaw * 200)
  const airChargeableIataKg = ceilHalfKg(Math.max(totalGrossKgRaw, iataVolumetricKg))
  const airChargeableExpressKg = ceilHalfKg(Math.max(totalGrossKgRaw, expressVolumetricKg))
  const expressDivisorExtraKg = roundTo(
    Math.max(0, airChargeableExpressKg - airChargeableIataKg),
    1,
  )

  const weightRt = totalGrossKgRaw / lclRatio
  const lclChargeableRt =
    totalVolumeCbmRaw > 0 || totalGrossKgRaw > 0
      ? roundTo(Math.max(totalVolumeCbmRaw, weightRt), 2)
      : 0

  const isVolumetricCargo = iataVolumetricKg > totalGrossWeightKg

  let containerFit: ContainerFitAdvice
  if (totalVolumeCbmRaw <= 0 && totalGrossKgRaw <= 0) {
    containerFit = {
      recommendedMode: 'LCL',
      containerCount: 0,
      utilizationPct: 0,
      lclToFclTip: false,
      adviceZh: '录入外箱尺寸与毛重即可自动核算体积、泡重与装柜方案',
      adviceEn: 'Enter carton dimensions & weight to compute CBM, chargeable weight, and container fit.',
    }
  } else if (totalVolumeCbmRaw < 14 && totalGrossKgRaw < 14000) {
    const util20 = Math.min(100, Math.round((totalVolumeCbmRaw / USABLE_20GP_CBM) * 100))
    containerFit = {
      recommendedMode: 'LCL',
      containerCount: 0,
      utilizationPct: util20,
      lclToFclTip: false,
      adviceZh: `适合海运拼箱 LCL（计费量 ${lclChargeableRt} RT）或空运（约占 20GP ${util20}%）`,
      adviceEn: `Best suited for LCL (${lclChargeableRt} RT) or Air (~${util20}% of a 20GP).`,
    }
  } else if (totalVolumeCbmRaw <= USABLE_20GP_CBM && totalGrossKgRaw <= USABLE_20GP_KG) {
    const util = Math.min(
      100,
      Math.round(Math.max(totalVolumeCbmRaw / USABLE_20GP_CBM, totalGrossKgRaw / USABLE_20GP_KG) * 100),
    )
    containerFit = {
      recommendedMode: '20GP',
      containerCount: 1,
      utilizationPct: util,
      lclToFclTip: true,
      adviceZh: `已达 14 CBM 盈亏平衡线：建议改订 1×20GP 整箱（装载率约 ${util}%），规避拼箱高额目的港拆箱费`,
      adviceEn: `Past 14 CBM LCL breakeven: book 1×20GP FCL (~${util}% load) to avoid LCL destination CFS/CISF fees.`,
    }
  } else if (totalVolumeCbmRaw <= USABLE_40GP_CBM && totalGrossKgRaw <= USABLE_40GP_KG) {
    const util = Math.min(
      100,
      Math.round(Math.max(totalVolumeCbmRaw / USABLE_40GP_CBM, totalGrossKgRaw / USABLE_40GP_KG) * 100),
    )
    containerFit = {
      recommendedMode: '40GP',
      containerCount: 1,
      utilizationPct: util,
      lclToFclTip: true,
      adviceZh: `推荐 1×40GP（装载率约 ${util}%）或直接订 1×40HQ 留出装柜余量`,
      adviceEn: `Fits 1×40GP (~${util}% load) or upgrade to 1×40HQ for safer loading clearance.`,
    }
  } else if (totalVolumeCbmRaw <= USABLE_40HQ_CBM && totalGrossKgRaw <= USABLE_40HQ_KG) {
    const util = Math.min(
      100,
      Math.round(Math.max(totalVolumeCbmRaw / USABLE_40HQ_CBM, totalGrossKgRaw / USABLE_40HQ_KG) * 100),
    )
    containerFit = {
      recommendedMode: '40HQ',
      containerCount: 1,
      utilizationPct: util,
      lclToFclTip: true,
      adviceZh: `推荐 1×40HQ 整箱（装载率约 ${util}%）`,
      adviceEn: `Recommended: 1×40HQ FCL (~${util}% load factor).`,
    }
  } else {
    const count = Math.max(
      Math.ceil(totalVolumeCbmRaw / USABLE_40HQ_CBM),
      Math.ceil(totalGrossKgRaw / USABLE_40HQ_KG),
    )
    const util = Math.min(
      100,
      Math.round(
        Math.max(totalVolumeCbmRaw / (count * USABLE_40HQ_CBM), totalGrossKgRaw / (count * USABLE_40HQ_KG)) * 100,
      ),
    )
    containerFit = {
      recommendedMode: 'MULTI_40HQ',
      containerCount: count,
      utilizationPct: util,
      lclToFclTip: true,
      adviceZh: `超单柜容量，建议拆分装运 ${count}×40HQ（平均装载率约 ${util}%）`,
      adviceEn: `Exceeds single 40HQ capacity: plan ${count}×40HQ (~${util}% average load).`,
    }
  }

  return {
    totalPieces,
    totalVolumeCbm,
    totalGrossWeightKg,
    iataVolumetricKg,
    expressVolumetricKg,
    airChargeableIataKg,
    airChargeableExpressKg,
    expressDivisorExtraKg,
    lclChargeableRt,
    isVolumetricCargo,
    containerFit,
  }
}
