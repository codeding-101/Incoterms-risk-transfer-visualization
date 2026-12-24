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
  notes?: string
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
}

export interface AuditContext {
  shipment: ShipmentContext
  lines: PreparedBillLine[]
  quoteLines: PreparedQuoteLine[]
  allInPresent: boolean
  allInIncludedIds: ReadonlySet<string>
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
