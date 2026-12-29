import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import {
  evaluateContractRateCardMatch,
  type ContractRateCard,
} from '@/domain/contracts/rateCardMatcher'
import { formatMoney } from '@/domain/primitives/money'
import { runFreightAudit } from './auditPipeline'
import type { AuditRuleConfig } from './ruleConfig'
import type {
  AuditFinding,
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
  /** Name of matching Contract Rate Card skipped because shipmentDate was outside its validity window. */
  expiredRateCardName?: string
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
  /** Optional rule toggle & threshold configuration (R1–R20). */
  ruleConfig?: AuditRuleConfig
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

    const matchResult = forcedCard
      ? { matchedCard: forcedCard, expiredCandidate: null }
      : evaluateContractRateCardMatch(shipmentCtx, rateCards)
    const activeCard = matchResult.matchedCard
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
        ruleConfig: input.ruleConfig,
      },
      { rulesPack },
    )

    shipments.push({
      blNo,
      shipment: shipmentCtx,
      billItems: items,
      report,
      hasIssues: report.findings.length > 0,
      matchedRateCardName: activeCard?.name,
      expiredRateCardName: matchResult.expiredCandidate?.name,
    })
  }

  // R15 Cross-B/L Duplicate Container Billing Check across Monthly SOA shipments
  const r15Disabled = input.ruleConfig?.disabledRuleIds.includes('R15_EQUIPMENT_AND_CONTAINER_AUDIT')
  const seenContainerCharge = new Map<string, { blNo: string; rawName: string }>()
  for (const s of r15Disabled ? [] : shipments) {
    const ccy = s.report.settlementCurrency
    const lineSummaryById = new Map(s.report.lineSummaries.map((ls) => [ls.lineItemId, ls]))
    const extraFindings: AuditFinding[] = []

    for (const item of s.billItems) {
      const normCntr = (item.containerNo ?? '').trim().toUpperCase().replace(/[\s-]+/g, '')
      if (!normCntr) continue
      const summary = lineSummaryById.get(item.id)
      if (!summary || summary.billedSettlementMinor <= 0) continue

      const chargeKey = summary.canonicalId ?? item.rawName.trim().toUpperCase()
      const key = `${normCntr}::${chargeKey}`
      const prev = seenContainerCharge.get(key)
      if (prev && prev.blNo !== s.blNo) {
        extraFindings.push({
          id: `R15_SOA_DUP_CNTR_${item.id}`,
          ruleId: 'R15_EQUIPMENT_AND_CONTAINER_AUDIT',
          category: 'equipment',
          severity: 'error',
          lineItemId: item.id,
          titleZh: `跨提单重复计费同一箱号（${normCntr}）`,
          titleEn: `Duplicate Container Billing Across Different B/Ls (${normCntr})`,
          detailZh: `箱号「${normCntr}」的「${item.rawName}」(${formatMoney(summary.billedSettlementMinor, ccy)}) 已在本月结单另一提单「${prev.blNo}」中收取，跨票重复请款同一集装箱同一费用项，建议全额核减。`,
          detailEn: `Container "${normCntr}" was already billed for "${item.rawName}" under B/L "${prev.blNo}" in this same Monthly SOA. Duplicate cross-B/L billing of ${formatMoney(summary.billedSettlementMinor, ccy)} should be credited.`,
          disputedAmountMinor: summary.billedSettlementMinor,
          evidence: {
            containerNo: normCntr,
            firstBlNo: prev.blNo,
            duplicateBlNo: s.blNo,
          },
        })
      } else if (!prev) {
        seenContainerCharge.set(key, { blNo: s.blNo, rawName: item.rawName })
      }
    }

    if (extraFindings.length > 0) {
      const nextFindings = [...s.report.findings, ...extraFindings]
      let nextHard = 0
      let nextAdvisory = 0
      const nextSummaries = s.report.lineSummaries.map((ls) => {
        const added = extraFindings.filter((f) => f.lineItemId === ls.lineItemId)
        if (added.length === 0) {
          nextHard += ls.hardDisputedMinor
          nextAdvisory += ls.advisoryDisputedMinor
          return ls
        }
        const mergedFindings = [...ls.findings, ...added]
        let maxHard = ls.hardDisputedMinor
        let maxAdvisory = ls.advisoryDisputedMinor
        for (const f of added) {
          if (f.isAdvisory) {
            if (f.disputedAmountMinor > maxAdvisory) maxAdvisory = f.disputedAmountMinor
          } else if (f.disputedAmountMinor > maxHard) {
            maxHard = f.disputedAmountMinor
          }
        }
        const hardDisputedMinor = Math.min(ls.billedSettlementMinor, maxHard)
        const remainingCap = Math.max(0, ls.billedSettlementMinor - hardDisputedMinor)
        const advisoryDisputedMinor = Math.min(remainingCap, maxAdvisory)
        nextHard += hardDisputedMinor
        nextAdvisory += advisoryDisputedMinor
        return {
          ...ls,
          hardDisputedMinor,
          advisoryDisputedMinor,
          auditedPayableMinor: ls.billedSettlementMinor - hardDisputedMinor,
          findings: mergedFindings,
        }
      })

      s.report = {
        ...s.report,
        totalHardDisputedMinor: nextHard,
        totalAdvisoryDisputedMinor: nextAdvisory,
        auditedPayableMinor: s.report.totalBilledMinor - nextHard,
        counts: {
          error: nextFindings.filter((f) => f.severity === 'error').length,
          warning: nextFindings.filter((f) => f.severity === 'warning').length,
          advisory: nextFindings.filter((f) => f.severity === 'advisory').length,
        },
        findings: nextFindings,
        lineSummaries: nextSummaries,
      }
      s.hasIssues = nextFindings.length > 0
    }

    if (s.hasIssues) flaggedShipments++
    totalBilledMinor += s.report.totalBilledMinor
    totalHardDisputedMinor += s.report.totalHardDisputedMinor
    totalAdvisoryDisputedMinor += s.report.totalAdvisoryDisputedMinor
    totalErrors += s.report.counts.error
    totalWarnings += s.report.counts.warning
    totalAdvisories += s.report.counts.advisory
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
