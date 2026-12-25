import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import {
  matchContractRateCard,
  type ContractRateCard,
} from '@/domain/contracts/rateCardMatcher'
import { runFreightAudit } from './auditPipeline'
import type {
  AuditReport,
  BillLineItem,
  CustomPolicyRule,
  PriorLedgerReference,
  ShipmentContext,
} from './types'

export interface BatchShipmentAuditItem {
  blNo: string
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  hasIssues: boolean
  /** Matched Contract Rate Card name if R4 contract audit ran on this B/L. */
  matchedRateCardName?: string
}

export interface BatchSoaAuditReport {
  settlementCurrency: CurrencyCode
  totalShipments: number
  flaggedShipments: number
  cleanShipments: number
  matchedContractShipments: number
  totalLines: number
  totalBilledMinor: number
  totalHardDisputedMinor: number
  totalAdvisoryDisputedMinor: number
  auditedPayableMinor: number
  counts: {
    error: number
    warning: number
    advisory: number
  }
  shipments: BatchShipmentAuditItem[]
}

export interface BatchSoaInput {
  /** Shared default settlement/trade context applied across B/L groups unless overridden. */
  defaultShipment: ShipmentContext
  /** Flat list of Monthly SOA line items tagged with `blNo`. */
  billItems: BillLineItem[]
  /** Optional per-B/L shipment context overrides (e.g. specific container count or LCL CBM). */
  perBlOverrides?: Record<string, Partial<ShipmentContext>>
  /** Optional prior ledger references for R8 cross-month duplicate billing detection. */
  priorLedgerRefs?: PriorLedgerReference[]
  /** Optional saved Contract Rate Cards for automatic R4 quote-variance auditing across Monthly SOAs. */
  contractRateCards?: ContractRateCard[]
  /** Optional explicit rate card ID applied to all matching shipments in this SOA. */
  forcedRateCardId?: string
  /** Optional user-defined enterprise audit redline policies (R14). */
  customPolicies?: CustomPolicyRule[]
  rulesPack?: RulesPack
}

/**
 * Groups a flat Monthly Statement of Account (SOA) by B/L / Shipment Ref and runs
 * the full 8-rule deterministic audit pipeline independently per shipment.
 */
export function runBatchSoaAudit(input: BatchSoaInput): BatchSoaAuditReport {
  const rulesPack = input.rulesPack ?? DEFAULT_RULES_PACK
  const grouped = new Map<string, BillLineItem[]>()

  for (const item of input.billItems) {
    const key = (item.blNo ?? '').trim() || 'UNASSIGNED'
    const list = grouped.get(key) ?? []
    list.push(item)
    grouped.set(key, list)
  }

  const shipments: BatchShipmentAuditItem[] = []
  let totalBilledMinor = 0
  let totalHardDisputedMinor = 0
  let totalAdvisoryDisputedMinor = 0
  let totalErrors = 0
  let totalWarnings = 0
  let totalAdvisories = 0
  let flaggedShipments = 0
  let matchedContractShipments = 0

  const rateCards = input.contractRateCards ?? []
  const forcedCard = input.forcedRateCardId
    ? rateCards.find((c) => c.id === input.forcedRateCardId) ?? null
    : null

  for (const [blNo, items] of grouped.entries()) {
    const override = input.perBlOverrides?.[blNo]
    const inferredContainers = Math.max(
      1,
      ...items
        .filter((i) => i.unit === 'per_container')
        .map((i) => Math.trunc(i.quantity)),
      override?.containerCount ?? input.defaultShipment.containerCount,
    )

    const shipmentCtx: ShipmentContext = {
      ...input.defaultShipment,
      ...override,
      shipmentRef: blNo,
      containerCount: override?.containerCount ?? inferredContainers,
      benchmarkFxRates: {
        ...input.defaultShipment.benchmarkFxRates,
        ...override?.benchmarkFxRates,
      },
    }

    const activeCard = forcedCard ?? matchContractRateCard(shipmentCtx, rateCards)
    if (activeCard) {
      matchedContractShipments += 1
      if (activeCard.fxMarkupLimitBps && !override?.fxMarkupThresholdBps) {
        shipmentCtx.fxMarkupThresholdBps = activeCard.fxMarkupLimitBps
      }
    }

    const report = runFreightAudit(
      {
        shipment: shipmentCtx,
        billItems: items,
        quoteItems: activeCard?.items,
        priorLedgerRefs: input.priorLedgerRefs,
        customPolicies: input.customPolicies,
      },
      { rulesPack },
    )

    const hasIssues = report.findings.length > 0
    if (hasIssues) flaggedShipments++

    totalBilledMinor += report.totalBilledMinor
    totalHardDisputedMinor += report.totalHardDisputedMinor
    totalAdvisoryDisputedMinor += report.totalAdvisoryDisputedMinor
    totalErrors += report.counts.error
    totalWarnings += report.counts.warning
    totalAdvisories += report.counts.advisory

    shipments.push({
      blNo,
      shipment: shipmentCtx,
      billItems: items,
      report,
      hasIssues,
      matchedRateCardName: activeCard?.name,
    })
  }

  // Sort flagged shipments with highest disputable savings to the top
  shipments.sort((a, b) => {
    if (b.report.totalHardDisputedMinor !== a.report.totalHardDisputedMinor) {
      return b.report.totalHardDisputedMinor - a.report.totalHardDisputedMinor
    }
    return b.report.findings.length - a.report.findings.length
  })

  return {
    settlementCurrency: input.defaultShipment.settlementCurrency,
    totalShipments: shipments.length,
    flaggedShipments,
    cleanShipments: shipments.length - flaggedShipments,
    matchedContractShipments,
    totalLines: input.billItems.length,
    totalBilledMinor,
    totalHardDisputedMinor,
    totalAdvisoryDisputedMinor,
    auditedPayableMinor: totalBilledMinor - totalHardDisputedMinor,
    counts: {
      error: totalErrors,
      warning: totalWarnings,
      advisory: totalAdvisories,
    },
    shipments,
  }
}
