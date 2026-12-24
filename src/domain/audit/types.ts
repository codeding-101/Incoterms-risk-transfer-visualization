import type {
  BillingUnit,
  ContainerSizeMode,
  CurrencyCode,
  IncotermCode,
  RulesPack,
  TradeParty,
  TransportMode,
} from '@/rules/types'
import type { NormalizedCharge } from '@/domain/normalizer/chargeNormalizer'

export type AuditSeverity = 'error' | 'warning' | 'advisory'

export type AuditCategory =
  | 'arithmetic'
  | 'duplicate'
  | 'unit'
  | 'quote'
  | 'fx'
  | 'incoterm'
  | 'benchmark'
  | 'weight_volume'
  | 'prior_duplicate'
  | 'lcl_trap'
  | 'junk_fee'

export interface ShipmentContext {
  shipmentRef?: string
  forwarderName?: string
  incoterm: IncotermCode
  userRole: TradeParty
  isNominatedForwarder?: boolean
  transportMode: TransportMode
  containerSize?: ContainerSizeMode
  containerCount: number
  blCount: number
  volumeCbm?: number
  /** Actual gross weight in KG for LCL W/M and AIR volumetric weight verification (R7). */
  actualGrossWeightKg?: number
  /** Volumetric ratio in KG per CBM (LCL default 1000, fast-boat 363/500, AIR default 167). */
  volumetricRatioKgPerCbm?: number
  originPortCode?: string
  settlementCurrency: CurrencyCode
  /**
   * Benchmark FX rates to settlementCurrency: 1 unit of key currency = rate units of settlementCurrency.
   * Example when settlementCurrency is CNY: { USD: 7.15, EUR: 7.75 }
   */
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>
  /** Basis points threshold before flagging FX markup (default 150 = 1.50%). */
  fxMarkupThresholdBps?: number
}

export interface BillLineItem {
  id: string
  rawName: string
  currency: CurrencyCode
  unitPrice: number
  quantity: number
  unit: BillingUnit
  billedAmount: number
  billedFxRate?: number
  billedSettlementAmount?: number
  containerNo?: string
  /** Optional B/L or Job reference number used for multi-shipment Monthly SOA batch auditing. */
  blNo?: string
  notes?: string
}

export interface PriorLedgerReference {
  recordId: string
  savedAt: string
  shipmentRef: string
  forwarderName: string
  billedLineKeys: Array<{
    rawName: string
    canonicalId: string | null
    billedSettlementMinor: number
  }>
}

export interface QuoteBaselineItem {
  id: string
  rawName: string
  currency: CurrencyCode
  unitPrice: number
  quantity?: number
  unit: BillingUnit
}

export interface PreparedBillLine {
  item: BillLineItem
  normalized: NormalizedCharge
  unitPriceMinor: number
  expectedOriginalMinor: number
  billedOriginalMinor: number
  effectiveFxRate: number
  expectedSettlementMinor: number
  billedSettlementMinor: number
}

export interface PreparedQuoteLine {
  item: QuoteBaselineItem
  normalized: NormalizedCharge
  unitPriceMinor: number
}

export interface AuditInput {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems?: QuoteBaselineItem[]
  /** Optional historical ledger summaries for cross-month duplicate billing detection (R8). */
  priorLedgerRefs?: PriorLedgerReference[]
}

export interface AuditContext {
  shipment: ShipmentContext
  lines: PreparedBillLine[]
  quoteLines: PreparedQuoteLine[]
  allInPresent: boolean
  allInIncludedIds: ReadonlySet<string>
  priorLedgerRefs: PriorLedgerReference[]
}

export interface AuditFinding {
  id: string
  ruleId: string
  category: AuditCategory
  severity: AuditSeverity
  lineItemId: string
  relatedLineItemIds?: string[]
  titleZh: string
  titleEn: string
  detailZh: string
  detailEn: string
  /** Disputable amount in settlementCurrency minor units. */
  disputedAmountMinor: number
  /** True for market-benchmark advisory estimates (tracked separately from hard errors/warnings). */
  isAdvisory?: boolean
  evidence?: Record<string, string | number | boolean>
}

export interface AuditRule {
  readonly id: string
  readonly category: AuditCategory
  evaluate(ctx: AuditContext, rules: RulesPack): AuditFinding[]
}

export interface LineAuditSummary {
  lineItemId: string
  rawName: string
  canonicalId: string | null
  canonicalNameZh: string | null
  canonicalNameEn: string | null
  billedSettlementMinor: number
  hardDisputedMinor: number
  advisoryDisputedMinor: number
  auditedPayableMinor: number
  findings: AuditFinding[]
}

export interface AuditReport {
  rulesVersion: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  totalAdvisoryDisputedMinor: number
  auditedPayableMinor: number
  counts: {
    error: number
    warning: number
    advisory: number
  }
  findings: AuditFinding[]
  lineSummaries: LineAuditSummary[]
}
