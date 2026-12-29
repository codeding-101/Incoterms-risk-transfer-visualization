import type { CurrencyCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'
import type { AuditFinding, AuditReport, ShipmentContext } from './types'

export type NegotiationLeverageTier = 'floor_mandatory' | 'target_warning' | 'stretch_advisory'

export interface NegotiationLineTactic {
  findingId: string
  ruleId: string
  tier: NegotiationLeverageTier
  titleZh: string
  titleEn: string
  disputedMinor: number
}

export interface NegotiationPlaybook {
  shipmentRef: string
  forwarderName: string
  currency: CurrencyCode
  totalBilledMinor: number
  /** Mandatory non-negotiable floor = line-capped sum of all `error` findings. */
  floorCreditMinor: number
  floorPayableMinor: number
  /** Recommended target = report.totalHardDisputedMinor (errors + non-advisory warnings). */
  targetCreditMinor: number
  targetPayableMinor: number
  /** Opening anchor = target + advisory market/receipt items (capped at totalBilledMinor). */
  stretchCreditMinor: number
  stretchPayableMinor: number
  floorTactics: NegotiationLineTactic[]
  targetTactics: NegotiationLineTactic[]
  stretchTactics: NegotiationLineTactic[]
  evidenceStamp: AuditEvidenceStamp
}

export type CounterOfferVerdict =
  | 'clean_bill'
  | 'accept_excellent'
  | 'accept_above_floor'
  | 'reject_below_floor'

export interface CounterOfferEvaluation {
  verdict: CounterOfferVerdict
  offeredCreditMinor: number
  resultingPayableMinor: number
  recoveryVsTargetPct: number
  shortfallVsFloorMinor: number
  shortfallVsTargetMinor: number
  recommendedCounterCreditMinor: number
  headlineZh: string
  headlineEn: string
  guidanceZh: string
  guidanceEn: string
  replyDraftZh: string
  replyDraftEn: string
}

function sumCappedByLine(report: AuditReport, predicate: (f: AuditFinding) => boolean): number {
  const lineBilledMap = new Map<string, number>()
  for (const s of report.lineSummaries) {
    lineBilledMap.set(s.lineItemId, Math.max(0, s.billedSettlementMinor))
  }

  const maxPerLine = new Map<string, number>()
  let billLevelSum = 0

  for (const f of report.findings) {
    if (!predicate(f) || f.disputedAmountMinor <= 0) continue
    if (!f.lineItemId) {
      billLevelSum += f.disputedAmountMinor
      continue
    }
    const cap = lineBilledMap.get(f.lineItemId) ?? f.disputedAmountMinor
    const prev = maxPerLine.get(f.lineItemId) ?? 0
    maxPerLine.set(f.lineItemId, Math.min(cap, Math.max(prev, f.disputedAmountMinor)))
  }

  let total = billLevelSum
  for (const v of maxPerLine.values()) total += v
  return Math.min(Math.max(0, report.totalBilledMinor), total)
}

/**
 * Pure deterministic 3-tier Freight Dispute Negotiation Playbook generator.
 * Separates non-negotiable mathematical/regulatory errors (`Floor`), contractual/FX warnings
 * (`Target`), and market-benchmark/receipt advisories (`Stretch`) with zero double-counting.
 */
export function buildNegotiationPlaybook(
  report: AuditReport,
  shipment: ShipmentContext,
): NegotiationPlaybook {
  const ccy = report.settlementCurrency
  const totalBilledMinor = Math.max(0, report.totalBilledMinor)

  const floorCreditMinor = Math.min(
    report.totalHardDisputedMinor,
    sumCappedByLine(report, (f) => !f.isAdvisory && f.severity === 'error'),
  )
  const targetCreditMinor = Math.min(totalBilledMinor, Math.max(floorCreditMinor, report.totalHardDisputedMinor))
  const stretchCreditMinor = Math.min(
    totalBilledMinor,
    Math.max(targetCreditMinor, report.totalHardDisputedMinor + report.totalAdvisoryDisputedMinor),
  )

  const floorTactics: NegotiationLineTactic[] = []
  const targetTactics: NegotiationLineTactic[] = []
  const stretchTactics: NegotiationLineTactic[] = []

  for (const f of report.findings) {
    if (f.disputedAmountMinor <= 0) continue
    const tactic: NegotiationLineTactic = {
      findingId: f.id,
      ruleId: f.ruleId,
      tier: f.isAdvisory
        ? 'stretch_advisory'
        : f.severity === 'error'
          ? 'floor_mandatory'
          : 'target_warning',
      titleZh: f.titleZh,
      titleEn: f.titleEn,
      disputedMinor: f.disputedAmountMinor,
    }
    if (tactic.tier === 'floor_mandatory') floorTactics.push(tactic)
    else if (tactic.tier === 'target_warning') targetTactics.push(tactic)
    else stretchTactics.push(tactic)
  }

  const ref = shipment.shipmentRef?.trim() || 'N/A'
  const fwd = shipment.forwarderName?.trim() || 'Forwarder'

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'negotiation_playbook',
    shipmentRef: ref,
    currency: ccy,
    totalBilledMinor,
    floorCreditMinor,
    targetCreditMinor,
    stretchCreditMinor,
  })

  return {
    shipmentRef: ref,
    forwarderName: fwd,
    currency: ccy,
    totalBilledMinor,
    floorCreditMinor,
    floorPayableMinor: Math.max(0, totalBilledMinor - floorCreditMinor),
    targetCreditMinor,
    targetPayableMinor: Math.max(0, totalBilledMinor - targetCreditMinor),
    stretchCreditMinor,
    stretchPayableMinor: Math.max(0, totalBilledMinor - stretchCreditMinor),
    floorTactics,
    targetTactics,
    stretchTactics,
    evidenceStamp,
  }
}

/**
 * Evaluates a forwarder's proposed Credit Note counter-offer against the 3-tier Playbook
 * and synthesizes a ready-to-paste bilingual counter-offer response.
 */
export function evaluateCounterOffer(
  playbook: NegotiationPlaybook,
  offeredCreditMinorRaw: number,
): CounterOfferEvaluation {
  const ccy = playbook.currency
  const offeredCreditMinor = Math.max(
    0,
    Math.min(playbook.totalBilledMinor, Math.round(offeredCreditMinorRaw)),
  )
  const resultingPayableMinor = Math.max(0, playbook.totalBilledMinor - offeredCreditMinor)

  if (playbook.targetCreditMinor === 0 && playbook.stretchCreditMinor === 0) {
    return {
      verdict: 'clean_bill',
      offeredCreditMinor,
      resultingPayableMinor,
      recoveryVsTargetPct: 100,
      shortfallVsFloorMinor: 0,
      shortfallVsTargetMinor: 0,
      recommendedCounterCreditMinor: 0,
      headlineZh: '本票账单无争议金额，无需谈判还价',
      headlineEn: 'Clean Invoice — No Negotiation Required',
      guidanceZh: '账单未发现可核减异常，可直接进入财务付款审核流程。',
      guidanceEn: 'No disputable overcharges detected; proceed directly to payment approval.',
      replyDraftZh: `单号 ${playbook.shipmentRef} 账单已核对无误，我司将按审定金额 ${formatMoney(playbook.totalBilledMinor, ccy)} 安排付款。`,
      replyDraftEn: `Debit Note ${playbook.shipmentRef} is verified clean. We will schedule payment for ${formatMoney(playbook.totalBilledMinor, ccy)}.`,
    }
  }

  const denom = playbook.targetCreditMinor > 0 ? playbook.targetCreditMinor : playbook.stretchCreditMinor
  const recoveryVsTargetPct =
    denom > 0 ? Math.min(200, Math.round((offeredCreditMinor / denom) * 100)) : 100
  const shortfallVsFloorMinor = Math.max(0, playbook.floorCreditMinor - offeredCreditMinor)
  const shortfallVsTargetMinor = Math.max(0, playbook.targetCreditMinor - offeredCreditMinor)

  const floorBulletsZh = playbook.floorTactics
    .slice(0, 4)
    .map((t, i) => `${i + 1}. ${t.titleZh}（${formatMoney(t.disputedMinor, ccy)}）`)
    .join('\n')
  const floorBulletsEn = playbook.floorTactics
    .slice(0, 4)
    .map((t, i) => `${i + 1}. ${t.titleEn} (${formatMoney(t.disputedMinor, ccy)})`)
    .join('\n')

  if (offeredCreditMinor >= playbook.targetCreditMinor) {
    return {
      verdict: 'accept_excellent',
      offeredCreditMinor,
      resultingPayableMinor,
      recoveryVsTargetPct,
      shortfallVsFloorMinor: 0,
      shortfallVsTargetMinor: 0,
      recommendedCounterCreditMinor: offeredCreditMinor,
      headlineZh: `建议直接接受并结案（覆盖目标核减 ${recoveryVsTargetPct}%）`,
      headlineEn: `Accept & Close Immediately (${recoveryVsTargetPct}% of Target Credit)`,
      guidanceZh: `货代提出的 ${formatMoney(offeredCreditMinor, ccy)} 核减方案已完整覆盖所有硬性错收与风险预警项，审定实付降至 ${formatMoney(resultingPayableMinor, ccy)}，建议立即锁定 Credit Note 编号归档放款。`,
      guidanceEn: `Forwarder's ${formatMoney(offeredCreditMinor, ccy)} Credit Note covers 100% of hard errors and warnings (net payable ${formatMoney(resultingPayableMinor, ccy)}). Lock the CN reference and close.`,
      replyDraftZh: `【确认接受核减方案】单号 ${playbook.shipmentRef}：\n感谢贵司高效配合。我司确认接受核减 ${formatMoney(offeredCreditMinor, ccy)} 的调整方案，调整后净应付为 ${formatMoney(resultingPayableMinor, ccy)}。请据此出具正式 Credit Note 或更正版 Debit Note，我司收到后即刻安排结算。（核对存证 ${playbook.evidenceStamp.shortCode}）`,
      replyDraftEn: `[Credit Note Accepted] Ref ${playbook.shipmentRef}:\nThank you for the prompt resolution. We accept the credit adjustment of ${formatMoney(offeredCreditMinor, ccy)}, bringing net payable to ${formatMoney(resultingPayableMinor, ccy)}. Please issue the revised Debit Note / Credit Note so finance can release payment promptly. (Ref: ${playbook.evidenceStamp.shortCode})`,
    }
  }

  if (offeredCreditMinor >= playbook.floorCreditMinor) {
    const midpoint = Math.round((offeredCreditMinor + playbook.targetCreditMinor) / 2)
    const midPayable = Math.max(0, playbook.totalBilledMinor - midpoint)
    return {
      verdict: 'accept_above_floor',
      offeredCreditMinor,
      resultingPayableMinor,
      recoveryVsTargetPct,
      shortfallVsFloorMinor: 0,
      shortfallVsTargetMinor,
      recommendedCounterCreditMinor: midpoint,
      headlineZh: `已过硬底线（可折中放行，或还价至 ${formatMoney(midpoint, ccy)}）`,
      headlineEn: `Above Mandatory Floor (Acceptable, or Counter at ${formatMoney(midpoint, ccy)})`,
      guidanceZh: `货代方案已覆盖全部硬性底线（${formatMoney(playbook.floorCreditMinor, ccy)}），距推荐目标仅差 ${formatMoney(shortfallVsTargetMinor, ccy)}。若急需放单/提货可直接确认，否则建议以折中额 ${formatMoney(midpoint, ccy)} 进行终轮收口。`,
      guidanceEn: `Offer covers all mandatory floor items (${formatMoney(playbook.floorCreditMinor, ccy)}) and sits ${formatMoney(shortfallVsTargetMinor, ccy)} shy of target. Accept if release is urgent, or send a final midpoint counter at ${formatMoney(midpoint, ccy)}.`,
      replyDraftZh: `【终轮折中确认函】单号 ${playbook.shipmentRef}：\n收到贵司核减 ${formatMoney(offeredCreditMinor, ccy)} 的回复。考虑到双方长期合作，我司可让步放弃部分市场参考项，但就报价/汇差偏离部分仍距合理水平相差 ${formatMoney(shortfallVsTargetMinor, ccy)}。建议双方各退一步按核减 ${formatMoney(midpoint, ccy)}（我司实付 ${formatMoney(midPayable, ccy)}）今日一次性结清。如确认请发更正账单，我司即刻付款。（存证 ${playbook.evidenceStamp.shortCode}）`,
      replyDraftEn: `[Final Compromise Proposal] Ref ${playbook.shipmentRef}:\nThank you for offering a ${formatMoney(offeredCreditMinor, ccy)} credit. In the spirit of ongoing partnership, we are prepared to waive advisory market benchmarks, but a ${formatMoney(shortfallVsTargetMinor, ccy)} gap remains on contract/FX items. Let's meet in the middle at a ${formatMoney(midpoint, ccy)} credit (net payable ${formatMoney(midPayable, ccy)}) to close and settle today. (Ref: ${playbook.evidenceStamp.shortCode})`,
    }
  }

  return {
    verdict: 'reject_below_floor',
    offeredCreditMinor,
    resultingPayableMinor,
    recoveryVsTargetPct,
    shortfallVsFloorMinor,
    shortfallVsTargetMinor,
    recommendedCounterCreditMinor: playbook.targetCreditMinor,
    headlineZh: `坚决拒绝：低于硬性底线 ${formatMoney(shortfallVsFloorMinor, ccy)}`,
    headlineEn: `Reject Offer: ${formatMoney(shortfallVsFloorMinor, ccy)} Below Mandatory Floor`,
    guidanceZh: `货代仅愿核减 ${formatMoney(offeredCreditMinor, ccy)}，甚至不足以覆盖明确可证的硬性错收底线（${formatMoney(playbook.floorCreditMinor, ccy)}，缺口 ${formatMoney(shortfallVsFloorMinor, ccy)}）。请拒绝此方案并重申目标核减 ${formatMoney(playbook.targetCreditMinor, ccy)}。`,
    guidanceEn: `Forwarder's ${formatMoney(offeredCreditMinor, ccy)} offer fails to cover verifiable hard-error floor deductions (${formatMoney(playbook.floorCreditMinor, ccy)}, shortfall ${formatMoney(shortfallVsFloorMinor, ccy)}). Reject and hold firm at ${formatMoney(playbook.targetCreditMinor, ccy)}.`,
    replyDraftZh: `【不予接受 — 硬性错收底线不可折让】单号 ${playbook.shipmentRef}：\n贵司提出的 ${formatMoney(offeredCreditMinor, ccy)} 核减额未能覆盖账单中的明确硬性错收项（最低法定/算术底线为 ${formatMoney(playbook.floorCreditMinor, ccy)}，尚差 ${formatMoney(shortfallVsFloorMinor, ccy)}）：\n${floorBulletsZh || '（详见所附核减清单）'}\n我司财务内控要求至少按审定核减 ${formatMoney(playbook.targetCreditMinor, ccy)}（净应付 ${formatMoney(playbook.targetPayableMinor, ccy)}）出具更正单，烦请重新核实并回复。（存证 ${playbook.evidenceStamp.shortCode}）`,
    replyDraftEn: `[Offer Declined — Mandatory Floor Items Unresolved] Ref ${playbook.shipmentRef}:\nWe cannot accept a ${formatMoney(offeredCreditMinor, ccy)} credit because it falls ${formatMoney(shortfallVsFloorMinor, ccy)} short of indisputable hard-error deductions (minimum floor: ${formatMoney(playbook.floorCreditMinor, ccy)}):\n${floorBulletsEn || '(See itemized audit findings attached)'}\nPer internal audit controls, please revise the invoice with a credit of ${formatMoney(playbook.targetCreditMinor, ccy)} (net payable ${formatMoney(playbook.targetPayableMinor, ccy)}) so we can approve settlement. (Ref: ${playbook.evidenceStamp.shortCode})`,
  }
}
