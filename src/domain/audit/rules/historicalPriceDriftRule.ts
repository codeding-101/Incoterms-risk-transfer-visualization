import type { RulesPack } from '@/rules'
import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule, PriorLedgerReference } from '../types'

const LOCAL_CHARGE_DRIFT_THRESHOLD_PCT = 15
const MAIN_CARRIAGE_DRIFT_THRESHOLD_PCT = 35

function normToken(val: string | undefined): string {
  return (val ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

function computeMedianMinor(sortedMinor: number[]): number {
  const n = sortedMinor.length
  if (n === 0) return 0
  const mid = Math.floor(n / 2)
  if (n % 2 === 1) return sortedMinor[mid]!
  return Math.round((sortedMinor[mid - 1]! + sortedMinor[mid]!) / 2)
}

function matchesLaneContext(
  ref: PriorLedgerReference,
  shipment: AuditContext['shipment'],
): boolean {
  if (ref.originPortCode && shipment.originPortCode) {
    if (normToken(ref.originPortCode) !== normToken(shipment.originPortCode)) return false
  }
  if (ref.transportMode && ref.transportMode !== shipment.transportMode) {
    return false
  }
  if (
    shipment.transportMode === 'FCL' &&
    ref.containerSize &&
    shipment.containerSize &&
    ref.containerSize !== shipment.containerSize
  ) {
    return false
  }
  return true
}

/**
 * R16: Historical Ledger Price-Creep Firewall
 * Cross-checks billed unit prices against the user's own archived local IndexedDB history
 * on the same origin port, transport mode, and equipment size (preferring same forwarder).
 * Catches silent 15%+ local-charge rate creep (and 35%+ main-freight spikes) even when
 * no formal Contract Rate Card or pre-booking quote is attached.
 */
export const historicalPriceDriftRule: AuditRule = {
  id: 'R16_HISTORICAL_PRICE_DRIFT',
  category: 'historical_drift',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    if (ctx.priorLedgerRefs.length === 0) return []

    const findings: AuditFinding[] = []
    const { shipment } = ctx
    const currentRefNorm = normToken(shipment.shipmentRef)
    const currentFwdNorm = normToken(shipment.forwarderName)

    // Skip canonical charges already explicitly governed by R4 quote/contract baseline
    const quotedCanonicalIds = new Set<string>()
    for (const q of ctx.quoteLines) {
      if (q.normalized.canonicalId) quotedCanonicalIds.add(q.normalized.canonicalId)
    }

    // Only compare against OTHER archived shipments on compatible port/mode/equipment lanes
    const laneCandidates = ctx.priorLedgerRefs.filter((ref) => {
      const refNorm = normToken(ref.shipmentRef)
      if (currentRefNorm && refNorm && refNorm === currentRefNorm) return false
      return matchesLaneContext(ref, shipment)
    })
    if (laneCandidates.length === 0) return []

    const sameForwarderCandidates = currentFwdNorm
      ? laneCandidates.filter((ref) => normToken(ref.forwarderName) === currentFwdNorm)
      : []

    for (const line of ctx.lines) {
      const { item, normalized } = line
      const canonicalId = normalized.canonicalId
      if (!canonicalId) continue
      if (quotedCanonicalIds.has(canonicalId)) continue
      if (line.billedOriginalMinor <= 0 || line.unitPriceMinor <= 0) continue

      const collectSamples = (pool: PriorLedgerReference[]) => {
        const prices: number[] = []
        const refs: string[] = []
        for (const ref of pool) {
          const matchingLines = ref.billedLineKeys.filter(
            (k) =>
              k.canonicalId === canonicalId &&
              k.unitPriceMinor !== undefined &&
              k.unitPriceMinor > 0 &&
              k.currency === item.currency &&
              k.unit === item.unit,
          )
          if (matchingLines.length === 0) continue
          // Use the lowest unit price on that prior shipment (avoid double-counting duplicate lines)
          const priorMin = Math.min(...matchingLines.map((k) => k.unitPriceMinor!))
          prices.push(priorMin)
          refs.push(ref.shipmentRef)
        }
        return { prices, refs }
      }

      // Prefer same-forwarder history; fall back to same-lane cross-forwarder history
      let scope: 'same_forwarder' | 'same_lane' = 'same_forwarder'
      let samples = collectSamples(sameForwarderCandidates)
      if (samples.prices.length === 0) {
        scope = 'same_lane'
        samples = collectSamples(laneCandidates)
      }
      if (samples.prices.length === 0) continue

      const sortedPrices = [...samples.prices].sort((a, b) => a - b)
      const medianPriorMinor = computeMedianMinor(sortedPrices)
      if (medianPriorMinor <= 0 || line.unitPriceMinor <= medianPriorMinor) continue

      const increasePct = Number(
        (((line.unitPriceMinor - medianPriorMinor) / medianPriorMinor) * 100).toFixed(1),
      )
      const isMainCarriage = normalized.entry?.stage === 'main_carriage'
      const thresholdPct = isMainCarriage
        ? (ctx.ruleThresholds?.historicalMainDriftPct ?? MAIN_CARRIAGE_DRIFT_THRESHOLD_PCT)
        : (ctx.ruleThresholds?.historicalLocalDriftPct ?? LOCAL_CHARGE_DRIFT_THRESHOLD_PCT)
      if (increasePct < thresholdPct) continue

      const excessUnitMinor = line.unitPriceMinor - medianPriorMinor
      const excessOrigMinor = multiplyMinorByQuantity(excessUnitMinor, item.quantity)
      const excessSettleMinor = convertMinorCurrency(
        excessOrigMinor,
        item.currency,
        shipment.settlementCurrency,
        line.effectiveFxRate,
      )
      if (excessSettleMinor <= 0) continue

      const sampleRefText = samples.refs.slice(0, 3).join(', ')
      const scopeZh = scope === 'same_forwarder' ? '同货代历史台账' : '同港口同柜型历史台账'
      const scopeEn =
        scope === 'same_forwarder'
          ? 'same-forwarder ledger history'
          : 'same-lane ledger history'

      findings.push({
        id: `R16_HIST_DRIFT_${item.id}`,
        ruleId: this.id,
        category: 'historical_drift',
        severity: isMainCarriage ? 'advisory' : 'warning',
        lineItemId: item.id,
        titleZh: `历史同航线单价暗涨 +${increasePct}%（对比 ${samples.prices.length} 票归档记录）`,
        titleEn: `Historical Rate Creep +${increasePct}% vs. ${samples.prices.length} Prior Archived Shipment(s)`,
        detailZh: `本单「${item.rawName}」单价 ${formatMoney(line.unitPriceMinor, item.currency)} 较${scopeZh}中位数 ${formatMoney(medianPriorMinor, item.currency)}（参考票据：${sampleRefText}）上涨 +${increasePct}%（超出 ${thresholdPct}% 预警线），按当前数量计约溢价 ${formatMoney(excessSettleMinor, shipment.settlementCurrency)}，建议要求货代说明涨价依据或按历史协议价回调。`,
        detailEn: `Unit price ${formatMoney(line.unitPriceMinor, item.currency)} for "${item.rawName}" is +${increasePct}% above your ${scopeEn} median of ${formatMoney(medianPriorMinor, item.currency)} across ${samples.prices.length} prior shipment(s) (${sampleRefText}), representing ~${formatMoney(excessSettleMinor, shipment.settlementCurrency)} potential rate creep.`,
        disputedAmountMinor: excessSettleMinor,
        isAdvisory: true,
        evidence: {
          scope,
          priorShipmentCount: samples.prices.length,
          medianPriorUnitMinor: medianPriorMinor,
          currentUnitMinor: line.unitPriceMinor,
          increasePct,
          thresholdPct,
        },
      })
    }

    return findings
  },
}
