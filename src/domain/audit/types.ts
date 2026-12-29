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
import type { AuditRuleConfig, AuditRuleThresholds } from './ruleConfig'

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
  | 'air_surcharge'
  | 'trade_lane'
  | 'tax_vat'
  | 'custom_policy'
  | 'equipment'
  | 'historical_drift'
  | 'express_rail'
  | 'billing_compliance'
  | 'surcharge_insurance'
  | 'trucking_exam'

export type CustomPolicyAction =
  | 'BLOCK_CHARGE'
  | 'MAX_UNIT_PRICE'
  | 'MAX_LINE_TOTAL'
  | 'REQUIRE_APPROVAL_OVER'

export interface CustomPolicyRule {
  id: string
  name: string
  enabled: boolean
  action: CustomPolicyAction
  severity: AuditSeverity
  /** Optional canonical taxonomy charge ID (e.g. 'doc_fee', 'origin_thc'). */
  canonicalId?: string
  /** Optional pipe/comma-separated case-insensitive keywords matched against raw charge names. */
  keywordPattern?: string
  /** Numeric cap or approval threshold for MAX_UNIT_PRICE / MAX_LINE_TOTAL / REQUIRE_APPROVAL_OVER. */
  limitAmount?: number
  /** Currency of limitAmount (defaults to shipment settlementCurrency when omitted). */
  limitCurrency?: CurrencyCode
  /** Optional forwarder substring filter (blank = applies to all forwarders). */
  forwarderPattern?: string
  /** Optional origin port UN/LOCODE filter (blank = applies to all ports). */
  originPortCode?: string
  /** Optional transport mode filter (blank = applies to all modes). */
  transportMode?: TransportMode
  /** Optional internal finance/SOP clause cited in findings and dispute sheets. */
  policyNote?: string
  updatedAt?: string
}

export type DestinationRegion =
  | 'US_WEST'
  | 'US_EAST'
  | 'EUROPE'
  | 'UK'
  | 'CANADA'
  | 'JAPAN'
  | 'SE_ASIA'
  | 'AUSTRALIA'
  | 'MIDDLE_EAST'
  | 'OTHER'

export interface ShipmentContext {
  shipmentRef?: string
  forwarderName?: string
  incoterm: IncotermCode
  userRole: TradeParty
  isNominatedForwarder?: boolean
  transportMode: TransportMode
  containerSize?: ContainerSizeMode
  containerCount: number
  /** Optional mixed container breakdown on a single B/L (e.g. { '20GP': 1, '40HQ': 2 }). */
  containerBreakdown?: Partial<Record<'20GP' | '40GP' | '40HQ' | '40RF', number>>
  blCount: number
  /** Optional ETD/ATD shipment date (YYYY-MM-DD) for contract rate-card effective-date matching. */
  shipmentDate?: string
  volumeCbm?: number
  /** Actual gross weight in KG for LCL W/M and AIR volumetric weight verification (R7). */
  actualGrossWeightKg?: number
  /** Volumetric ratio in KG per CBM (LCL default 1000, fast-boat 363/500, AIR default 167). */
  volumetricRatioKgPerCbm?: number
  originPortCode?: string
  /** Optional destination port UN/LOCODE (e.g. USLAX, NLRTM) for buyer-side import benchmarks (R6). */
  destinationPortCode?: string
  /** Optional destination trade-lane region for R12 geographic/regulatory surcharge auditing. */
  destinationRegion?: DestinationRegion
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
  originPortCode?: string
  destinationRegion?: DestinationRegion
  transportMode?: TransportMode
  containerSize?: ContainerSizeMode
  settlementCurrency?: CurrencyCode
  billedLineKeys: Array<{
    rawName: string
    canonicalId: string | null
    billedSettlementMinor: number
    /** Optional unit price in original currency minor units for R16 historical rate-creep detection. */
    unitPriceMinor?: number
    currency?: CurrencyCode
    unit?: BillingUnit
    quantity?: number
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
  /** Optional user-defined enterprise audit redline policies (R14). */
  customPolicies?: CustomPolicyRule[]
  /** Optional rule toggle (disabledRuleIds) & threshold overrides (R1–R20). */
  ruleConfig?: AuditRuleConfig
}

export interface AuditContext {
  shipment: ShipmentContext
  lines: PreparedBillLine[]
  quoteLines: PreparedQuoteLine[]
  allInPresent: boolean
  allInIncludedIds: ReadonlySet<string>
  priorLedgerRefs: PriorLedgerReference[]
  customPolicies: CustomPolicyRule[]
  ruleThresholds?: AuditRuleThresholds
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
