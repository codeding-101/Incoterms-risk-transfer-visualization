import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import type { BillLineItem, ShipmentContext } from './types'

export type GuardrailSeverity = 'error' | 'warning' | 'info'

export type GuardrailCode =
  | 'FX_OUT_OF_RANGE'
  | 'FX_INVALID'
  | 'UNIT_QTY_CONFLICT'
  | 'EXTREME_VALUE'
  | 'ZERO_VALUE'
  | 'NEGATIVE_VALUE'
  | 'CREDIT_LINE_HINT'

export interface InputGuardrailIssue {
  code: GuardrailCode
  severity: GuardrailSeverity
  field: 'fx' | 'quantity' | 'unit' | 'unitPrice' | 'billedAmount' | 'shipment'
  lineItemId?: string
  currency?: CurrencyCode
  messageZh: string
  messageEn: string
  /** Optional safe 1-click patch for a BillLineItem (e.g., snap quantity to blCount). */
  quickFixPatch?: Partial<BillLineItem>
  quickFixLabelZh?: string
  quickFixLabelEn?: string
}

export interface PlausibleFxBand {
  min: number
  max: number
  typical: number
}

export const EXTREME_LIMITS = {
  MAX_SAFE_UNIT_PRICE: 10_000_000, // 10M per unit
  MAX_SAFE_AMOUNT: 100_000_000, // 100M per single line
  MAX_SAFE_QUANTITY: 100_000,
  MAX_CONTAINER_OR_BL_QTY: 500,
  MIN_FX_RATE: 0.0001,
  MAX_FX_RATE: 10_000,
} as const

/**
 * USD-anchored plausible commercial FX ranges (1 USD = X currency).
 * Used to derive realistic corridors for any supported currency pair:
 * e.g., USD/CNY = 6.50–8.50, EUR/CNY ≈ 7.00–9.20, GBP/CNY ≈ 8.00–10.80.
 */
const EXPLICIT_FX_TO_CNY: Partial<Record<CurrencyCode, PlausibleFxBand>> = {
  USD: { min: 6.5, max: 8.5, typical: 7.15 },
  EUR: { min: 7.0, max: 9.2, typical: 7.75 },
  GBP: { min: 8.0, max: 10.8, typical: 9.1 },
  HKD: { min: 0.8, max: 1.05, typical: 0.92 },
  JPY: { min: 0.035, max: 0.065, typical: 0.048 },
}

const USD_ANCHOR_TYPICAL: Record<CurrencyCode, number> = {
  USD: 1,
  CNY: 7.15,
  EUR: 0.92,
  GBP: 0.79,
  HKD: 7.8,
  JPY: 152,
}

/**
 * Safely sanitizes a user-typed numeric input so NaN, Infinity, or unsafe magnitudes
 * never crash fixed-point BigInt calculations.
 */
export function clampSafeNumber(
  raw: number,
  options?: { min?: number; max?: number; fallback?: number },
): number {
  const fallback = options?.fallback ?? 0
  if (!Number.isFinite(raw)) return fallback
  const min = options?.min ?? -EXTREME_LIMITS.MAX_SAFE_AMOUNT
  const max = options?.max ?? EXTREME_LIMITS.MAX_SAFE_AMOUNT
  if (raw < min) return min
  if (raw > max) return max
  return raw
}

/**
 * Returns the plausible commercial FX rate corridor for converting 1 unit of `fromCurrency`
 * into `toCurrency` (settlement currency).
 */
export function getPlausibleFxBand(
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
): PlausibleFxBand | null {
  if (fromCurrency === toCurrency) {
    return { min: 0.99, max: 1.01, typical: 1 }
  }
  if (toCurrency === 'CNY' && EXPLICIT_FX_TO_CNY[fromCurrency]) {
    return EXPLICIT_FX_TO_CNY[fromCurrency]!
  }
  if (fromCurrency === 'CNY' && EXPLICIT_FX_TO_CNY[toCurrency]) {
    const inv = EXPLICIT_FX_TO_CNY[toCurrency]!
    return {
      min: Number((1 / inv.max).toFixed(4)),
      max: Number((1 / inv.min).toFixed(4)),
      typical: Number((1 / inv.typical).toFixed(4)),
    }
  }
  const fromPerUsd = USD_ANCHOR_TYPICAL[fromCurrency]
  const toPerUsd = USD_ANCHOR_TYPICAL[toCurrency]
  if (!fromPerUsd || !toPerUsd) return null
  const crossTypical = toPerUsd / fromPerUsd
  return {
    min: Number((crossTypical * 0.75).toFixed(4)),
    max: Number((crossTypical * 1.25).toFixed(4)),
    typical: Number(crossTypical.toFixed(4)),
  }
}

/**
 * Validates ShipmentContext benchmark FX rates and shipment physical counts for realistic ranges.
 */
export function validateShipmentGuardrails(shipment: ShipmentContext): InputGuardrailIssue[] {
  const issues: InputGuardrailIssue[] = []
  const settle = shipment.settlementCurrency

  for (const [ccyKey, rate] of Object.entries(shipment.benchmarkFxRates)) {
    const ccy = ccyKey as CurrencyCode
    if (ccy === settle || rate === undefined) continue

    if (!Number.isFinite(rate) || rate <= 0) {
      issues.push({
        code: 'FX_INVALID',
        severity: 'error',
        field: 'fx',
        currency: ccy,
        messageZh: `基准汇率 ${ccy}/${settle} 必须大于 0，请重新核对。`,
        messageEn: `Benchmark FX rate ${ccy}/${settle} must be greater than 0.`,
      })
      continue
    }

    const band = getPlausibleFxBand(ccy, settle)
    if (band && (rate < band.min || rate > band.max)) {
      issues.push({
        code: 'FX_OUT_OF_RANGE',
        severity: 'warning',
        field: 'fx',
        currency: ccy,
        messageZh: `基准汇率 ${ccy}/${settle} = ${rate} 超出常规市场区间（${band.min}–${band.max}），请确认是否录错小数位或币种方向。`,
        messageEn: `Benchmark FX ${ccy}/${settle} = ${rate} is outside the plausible market band (${band.min}–${band.max}). Verify decimal placement or currency direction.`,
      })
    }
  }

  if (shipment.containerCount > EXTREME_LIMITS.MAX_CONTAINER_OR_BL_QTY) {
    issues.push({
      code: 'EXTREME_VALUE',
      severity: 'warning',
      field: 'shipment',
      messageZh: `柜量 ${shipment.containerCount} 超过常规单票上限（${EXTREME_LIMITS.MAX_CONTAINER_OR_BL_QTY}），请核对是否误填箱数/件数。`,
      messageEn: `Container count (${shipment.containerCount}) exceeds typical single-shipment ceiling (${EXTREME_LIMITS.MAX_CONTAINER_OR_BL_QTY}).`,
    })
  }

  if (shipment.blCount > EXTREME_LIMITS.MAX_CONTAINER_OR_BL_QTY) {
    issues.push({
      code: 'EXTREME_VALUE',
      severity: 'warning',
      field: 'shipment',
      messageZh: `提单票数 ${shipment.blCount} 异常偏大，请确认是否为单票审计。`,
      messageEn: `B/L count (${shipment.blCount}) is unusually high for a single-shipment audit.`,
    })
  }

  if (shipment.fxMarkupThresholdBps !== undefined && shipment.fxMarkupThresholdBps > 2000) {
    issues.push({
      code: 'EXTREME_VALUE',
      severity: 'warning',
      field: 'shipment',
      messageZh: `汇差预警阈值 ${(shipment.fxMarkupThresholdBps / 100).toFixed(1)}% 偏高，可能漏掉隐性汇差扣款。`,
      messageEn: `FX markup threshold (${(shipment.fxMarkupThresholdBps / 100).toFixed(1)}%) is very loose and may miss hidden FX markups.`,
    })
  }

  return issues
}

/**
 * Validates an individual BillLineItem for FX plausibility, unit×quantity semantic conflicts,
 * and extreme / zero / negative numerical guardrails.
 */
export function validateBillLineGuardrails(
  item: BillLineItem,
  shipment: ShipmentContext,
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): InputGuardrailIssue[] {
  const issues: InputGuardrailIssue[] = []
  const settle = shipment.settlementCurrency
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const norm = normalizer.normalize(item.rawName)

  // 1. FX rate plausibility on foreign-currency rows
  if (item.currency !== settle && item.billedFxRate !== undefined) {
    const rate = item.billedFxRate
    const band = getPlausibleFxBand(item.currency, settle)
    const suggestedFx = shipment.benchmarkFxRates[item.currency] ?? band?.typical ?? 1

    if (!Number.isFinite(rate) || rate <= 0) {
      issues.push({
        code: 'FX_INVALID',
        severity: 'error',
        field: 'fx',
        lineItemId: item.id,
        currency: item.currency,
        messageZh: `账单汇率不可为 0 或负数，已建议重置为基准汇率 ${suggestedFx}。`,
        messageEn: `Invoice FX rate cannot be zero or negative; reset to benchmark ${suggestedFx}.`,
        quickFixPatch: { billedFxRate: suggestedFx },
        quickFixLabelZh: `恢复 ${suggestedFx}`,
        quickFixLabelEn: `Use ${suggestedFx}`,
      })
    } else if (band && (rate < band.min || rate > band.max)) {
      issues.push({
        code: 'FX_OUT_OF_RANGE',
        severity: 'warning',
        field: 'fx',
        lineItemId: item.id,
        currency: item.currency,
        messageZh: `${item.currency}/${settle} 账单汇率 ${rate} 超出常规区间 ${band.min}–${band.max}，请核实是否输错。`,
        messageEn: `${item.currency}/${settle} FX rate ${rate} is outside plausible range ${band.min}–${band.max}.`,
        quickFixPatch: { billedFxRate: suggestedFx },
        quickFixLabelZh: `改用基准 ${suggestedFx}`,
        quickFixLabelEn: `Use ${suggestedFx}`,
      })
    }
  }

  // 2. Quantity & extreme numerical checks
  if (!Number.isFinite(item.quantity) || item.quantity < 0) {
    issues.push({
      code: 'NEGATIVE_VALUE',
      severity: 'error',
      field: 'quantity',
      lineItemId: item.id,
      messageZh: `计费数量不能为负数（冲红减免请使用负单价/负金额，数量保持正数）。`,
      messageEn: `Quantity cannot be negative (use negative unit price/amount for credit reversals).`,
      quickFixPatch: { quantity: Math.abs(item.quantity || 1) },
      quickFixLabelZh: `改为正数`,
      quickFixLabelEn: `Make positive`,
    })
  } else if (item.quantity === 0 && item.rawName.trim().length > 0) {
    issues.push({
      code: 'ZERO_VALUE',
      severity: 'info',
      field: 'quantity',
      lineItemId: item.id,
      messageZh: `数量为 0，该行原币与本币折合均为 0。`,
      messageEn: `Quantity is 0; this line contributes 0 to totals.`,
    })
  } else if (
    item.quantity > EXTREME_LIMITS.MAX_SAFE_QUANTITY ||
    ((item.unit === 'per_container' || item.unit === 'per_bl' || item.unit === 'per_shipment') &&
      item.quantity > EXTREME_LIMITS.MAX_CONTAINER_OR_BL_QTY)
  ) {
    issues.push({
      code: 'EXTREME_VALUE',
      severity: 'error',
      field: 'quantity',
      lineItemId: item.id,
      messageZh: `数量 ${item.quantity} 属于极端超大值，请确认是否错把总金额填入了数量列。`,
      messageEn: `Quantity ${item.quantity} is extraordinarily high — check whether amount was entered into quantity.`,
    })
  }

  // 3. Unit × Quantity × Charge Semantic Conflict Checks (instant pre-audit feedback)
  if (item.quantity > 0) {
    if (
      (item.unit === 'per_bl' || item.unit === 'per_shipment') &&
      item.quantity > shipment.blCount
    ) {
      const looksLikeContainerCount =
        shipment.containerCount > shipment.blCount && item.quantity === shipment.containerCount
      issues.push({
        code: 'UNIT_QTY_CONFLICT',
        severity: 'warning',
        field: 'quantity',
        lineItemId: item.id,
        messageZh: looksLikeContainerCount
          ? `单位为「按票」但数量填了柜量 ${item.quantity}（发运提单仅 ${shipment.blCount} 票），存在逻辑冲突。`
          : `单位为「按票」但数量 ${item.quantity} 大于提单票数 ${shipment.blCount}，请核实。`,
        messageEn: looksLikeContainerCount
          ? `Unit is Per B/L but quantity matches container count (${item.quantity} vs ${shipment.blCount} B/L).`
          : `Unit is Per B/L but quantity (${item.quantity}) exceeds B/L count (${shipment.blCount}).`,
        quickFixPatch: { quantity: shipment.blCount },
        quickFixLabelZh: `改为 ${shipment.blCount} 票`,
        quickFixLabelEn: `Set ${shipment.blCount} B/L`,
      })
    } else if (
      item.unit === 'per_container' &&
      (shipment.transportMode === 'FCL' || shipment.transportMode === 'RAIL') &&
      item.quantity > shipment.containerCount
    ) {
      issues.push({
        code: 'UNIT_QTY_CONFLICT',
        severity: 'warning',
        field: 'quantity',
        lineItemId: item.id,
        messageZh: `按柜计费数量 ${item.quantity} 大于发运总柜量 ${shipment.containerCount}，请核实是否多计柜数。`,
        messageEn: `Per-container quantity (${item.quantity}) exceeds shipment container count (${shipment.containerCount}).`,
        quickFixPatch: { quantity: shipment.containerCount },
        quickFixLabelZh: `改为 ${shipment.containerCount} 柜`,
        quickFixLabelEn: `Set ${shipment.containerCount} cntr`,
      })
    } else if (
      item.unit === 'per_container' &&
      norm.entry?.expectedUnitFcl === 'per_bl' &&
      item.quantity > shipment.blCount
    ) {
      issues.push({
        code: 'UNIT_QTY_CONFLICT',
        severity: 'warning',
        field: 'unit',
        lineItemId: item.id,
        messageZh: `「${norm.entry.nameZh}」惯例按票计费，当前却选了按柜 × ${item.quantity}，将触发 R3 按票错按柜异常。`,
        messageEn: `"${norm.entry.nameEn}" is normally billed Per B/L, not Per Container × ${item.quantity} (triggers R3).`,
        quickFixPatch: { unit: 'per_bl', quantity: shipment.blCount },
        quickFixLabelZh: `改按票 (${shipment.blCount})`,
        quickFixLabelEn: `Use Per B/L (${shipment.blCount})`,
      })
    }
  }

  // 4. Unit price & billed amount extreme / credit-note guardrails
  if (
    Math.abs(item.unitPrice) > EXTREME_LIMITS.MAX_SAFE_UNIT_PRICE ||
    Math.abs(item.billedAmount) > EXTREME_LIMITS.MAX_SAFE_AMOUNT
  ) {
    issues.push({
      code: 'EXTREME_VALUE',
      severity: 'error',
      field: 'billedAmount',
      lineItemId: item.id,
      messageZh: `单价或金额超出单票常规上限（单价 1,000 万 / 行额 1 亿），请核实是否多输零位。`,
      messageEn: `Unit price or line amount exceeds safe single-line ceiling (10M unit / 100M total). Verify decimals.`,
    })
  } else if (item.billedAmount < 0 || item.unitPrice < 0) {
    issues.push({
      code: 'CREDIT_LINE_HINT',
      severity: 'info',
      field: 'billedAmount',
      lineItemId: item.id,
      messageZh: `识别为冲红 / 减免行（负值），系统将自动免除重复项误报。`,
      messageEn: `Negative credit reversal / discount line detected (excluded from false R2 duplicates).`,
    })
  } else if (
    item.rawName.trim().length > 0 &&
    item.unitPrice === 0 &&
    item.billedAmount === 0 &&
    item.quantity > 0
  ) {
    issues.push({
      code: 'ZERO_VALUE',
      severity: 'info',
      field: 'unitPrice',
      lineItemId: item.id,
      messageZh: `该行单价与金额均为 0，仅作备案不计入应付总额。`,
      messageEn: `Zero unit price & billed amount; recorded for reference only.`,
    })
  }

  return issues
}

/**
 * Convenience aggregator returning all shipment-level and line-level guardrail issues.
 */
export function validateAllInputs(
  shipment: ShipmentContext,
  billItems: BillLineItem[],
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): {
  shipmentIssues: InputGuardrailIssue[]
  lineIssuesById: Map<string, InputGuardrailIssue[]>
  totalErrorCount: number
  totalWarningCount: number
} {
  const shipmentIssues = validateShipmentGuardrails(shipment)
  const lineIssuesById = new Map<string, InputGuardrailIssue[]>()
  let totalErrorCount = shipmentIssues.filter((i) => i.severity === 'error').length
  let totalWarningCount = shipmentIssues.filter((i) => i.severity === 'warning').length

  for (const item of billItems) {
    const list = validateBillLineGuardrails(item, shipment, rulesPack)
    if (list.length > 0) {
      lineIssuesById.set(item.id, list)
      totalErrorCount += list.filter((i) => i.severity === 'error').length
      totalWarningCount += list.filter((i) => i.severity === 'warning').length
    }
  }

  return { shipmentIssues, lineIssuesById, totalErrorCount, totalWarningCount }
}
