import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import {
  convertMinorCurrency,
  multiplyMinorByQuantity,
  toMinor,
} from '@/domain/primitives/money'
import { arithmeticRule } from './rules/arithmeticRule'
import { duplicateRule } from './rules/duplicateRule'
import { unitMismatchRule } from './rules/unitMismatchRule'
import { quoteVarianceRule } from './rules/quoteVarianceRule'
import { fxMarkupRule } from './rules/fxMarkupRule'
import { incotermAndBenchmarkRule } from './rules/incotermAndBenchmarkRule'
import { chargeableWeightRule } from './rules/chargeableWeightRule'
import { priorLedgerDuplicateRule } from './rules/priorLedgerDuplicateRule'
import { lclDestinationTrapRule } from './rules/lclDestinationTrapRule'
import { junkFeeRule } from './rules/junkFeeRule'
import { airFreightAndFscRule } from './rules/airFreightAndFscRule'
import { tradeLaneRule } from './rules/tradeLaneRule'
import { freightVatTaxRule } from './rules/freightVatTaxRule'
import { customPolicyRule } from './rules/customPolicyRule'
import { equipmentCoherenceRule } from './rules/equipmentCoherenceRule'
import { historicalPriceDriftRule } from './rules/historicalPriceDriftRule'
import { expressAndRailRule } from './rules/expressAndRailRule'
import { billingComplianceRule } from './rules/billingComplianceRule'
import { surchargeAndInsuranceRule } from './rules/surchargeAndInsuranceRule'
import { truckingExamAndPortFeeRule } from './rules/truckingExamAndPortFeeRule'
import { resolveRuleThresholds } from './ruleConfig'
import type {
  AuditContext,
  AuditFinding,
  AuditInput,
  AuditReport,
  AuditRule,
  LineAuditSummary,
  PreparedBillLine,
  PreparedQuoteLine,
} from './types'

export const DEFAULT_AUDIT_RULES: readonly AuditRule[] = [
  arithmeticRule,
  duplicateRule,
  unitMismatchRule,
  quoteVarianceRule,
  fxMarkupRule,
  incotermAndBenchmarkRule,
  chargeableWeightRule,
  priorLedgerDuplicateRule,
  lclDestinationTrapRule,
  junkFeeRule,
  airFreightAndFscRule,
  tradeLaneRule,
  freightVatTaxRule,
  customPolicyRule,
  equipmentCoherenceRule,
  historicalPriceDriftRule,
  expressAndRailRule,
  billingComplianceRule,
  surchargeAndInsuranceRule,
  truckingExamAndPortFeeRule,
]

function resolveEffectiveFxRate(
  itemCurrency: PreparedBillLine['item']['currency'],
  settlementCurrency: AuditInput['shipment']['settlementCurrency'],
  billedFxRate: number | undefined,
  benchmarkFxRates: AuditInput['shipment']['benchmarkFxRates'],
): number {
  if (itemCurrency === settlementCurrency) return 1
  if (billedFxRate !== undefined && billedFxRate > 0) return billedFxRate
  const bench = benchmarkFxRates[itemCurrency]
  if (bench !== undefined && bench > 0) return bench
  return 1
}

export function runFreightAudit(
  input: AuditInput,
  options?: {
    rulesPack?: RulesPack
    rules?: readonly AuditRule[]
  },
): AuditReport {
  const rulesPack = options?.rulesPack ?? DEFAULT_RULES_PACK
  const rules = options?.rules ?? DEFAULT_AUDIT_RULES
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const { settlementCurrency, benchmarkFxRates } = input.shipment

  const preparedLines: PreparedBillLine[] = input.billItems.map((item) => {
    const normalized = normalizer.normalize(item.rawName)
    const unitPriceMinor = toMinor(item.unitPrice, item.currency)
    const expectedOriginalMinor = multiplyMinorByQuantity(unitPriceMinor, item.quantity)
    const billedOriginalMinor = toMinor(item.billedAmount, item.currency)
    const effectiveFxRate = resolveEffectiveFxRate(
      item.currency,
      settlementCurrency,
      item.billedFxRate,
      benchmarkFxRates,
    )
    const expectedSettlementMinor = convertMinorCurrency(
      billedOriginalMinor,
      item.currency,
      settlementCurrency,
      effectiveFxRate,
    )
    const billedSettlementMinor =
      item.billedSettlementAmount !== undefined
        ? toMinor(item.billedSettlementAmount, settlementCurrency)
        : expectedSettlementMinor

    return {
      item,
      normalized,
      unitPriceMinor,
      expectedOriginalMinor,
      billedOriginalMinor,
      effectiveFxRate,
      expectedSettlementMinor,
      billedSettlementMinor,
    }
  })

  const preparedQuoteLines: PreparedQuoteLine[] = (input.quoteItems ?? []).map((item) => ({
    item,
    normalized: normalizer.normalize(item.rawName),
    unitPriceMinor: toMinor(item.unitPrice, item.currency),
  }))

  const allInEntry = rulesPack.taxonomy.charges.find((c) => c.id === 'ocean_freight_all_in')
  const allInIncludedIds = new Set<string>(allInEntry?.includesCharges ?? [])
  const allInPresent = preparedLines.some(
    (l) => l.normalized.canonicalId === 'ocean_freight_all_in',
  )

  const ruleThresholds = resolveRuleThresholds(input.ruleConfig)
  const disabledRuleSet = new Set(input.ruleConfig?.disabledRuleIds ?? [])

  const ctx: AuditContext = {
    shipment: input.shipment,
    lines: preparedLines,
    quoteLines: preparedQuoteLines,
    allInPresent,
    allInIncludedIds,
    priorLedgerRefs: input.priorLedgerRefs ?? [],
    customPolicies: input.customPolicies ?? [],
    ruleThresholds,
  }

  const allFindings: AuditFinding[] = []
  for (const rule of rules) {
    if (disabledRuleSet.has(rule.id)) continue
    allFindings.push(...rule.evaluate(ctx, rulesPack))
  }

  const findingsByLine = new Map<string, AuditFinding[]>()
  for (const finding of allFindings) {
    const list = findingsByLine.get(finding.lineItemId) ?? []
    list.push(finding)
    findingsByLine.set(finding.lineItemId, list)
  }

  let totalBilledMinor = 0
  let totalHardDisputedMinor = 0
  let totalAdvisoryDisputedMinor = 0

  const lineSummaries: LineAuditSummary[] = preparedLines.map((line) => {
    const lineFindings = findingsByLine.get(line.item.id) ?? []
    const lineBilled = Math.max(0, line.billedSettlementMinor)

    // Deduplicate overlapping findings on the same line item:
    // take the maximum disputable saving among hard findings, capped at line's billed settlement amount.
    let maxHard = 0
    let maxAdvisory = 0

    for (const f of lineFindings) {
      if (f.isAdvisory) {
        if (f.disputedAmountMinor > maxAdvisory) maxAdvisory = f.disputedAmountMinor
      } else {
        if (f.disputedAmountMinor > maxHard) maxHard = f.disputedAmountMinor
      }
    }

    const hardDisputedMinor = Math.min(lineBilled, maxHard)
    const remainingCap = Math.max(0, lineBilled - hardDisputedMinor)
    const advisoryDisputedMinor = Math.min(remainingCap, maxAdvisory)

    totalBilledMinor += lineBilled
    totalHardDisputedMinor += hardDisputedMinor
    totalAdvisoryDisputedMinor += advisoryDisputedMinor

    return {
      lineItemId: line.item.id,
      rawName: line.item.rawName,
      canonicalId: line.normalized.canonicalId,
      canonicalNameZh: line.normalized.entry?.nameZh ?? null,
      canonicalNameEn: line.normalized.entry?.nameEn ?? null,
      billedSettlementMinor: lineBilled,
      hardDisputedMinor,
      advisoryDisputedMinor,
      auditedPayableMinor: lineBilled - hardDisputedMinor,
      findings: lineFindings,
    }
  })

  const counts = {
    error: allFindings.filter((f) => f.severity === 'error').length,
    warning: allFindings.filter((f) => f.severity === 'warning').length,
    advisory: allFindings.filter((f) => f.severity === 'advisory').length,
  }

  return {
    rulesVersion: rulesPack.taxonomy.version,
    settlementCurrency,
    totalBilledMinor,
    totalHardDisputedMinor,
    totalAdvisoryDisputedMinor,
    auditedPayableMinor: totalBilledMinor - totalHardDisputedMinor,
    counts,
    findings: allFindings,
    lineSummaries,
  }
}

export * from './types'
