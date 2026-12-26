import { addDays, diffDays, type IsoDate } from '@/domain/primitives/isoDate'
import { formatMoney } from '@/domain/primitives/money'
import type { CurrencyCode } from '@/rules/types'
import type { DDCalculationInput, DDCalculationResult } from './ddCalculator'

/**
 * Billing party classification under US FMC Final Rule 46 CFR Part 541 (OSRA 2022, effective May 28, 2024).
 * - `vocc`: Vessel-Operating Common Carrier (ocean carrier) — 30 calendar days from last charge incurred (§ 541.7(a)).
 * - `nvocc`: Non-Vessel-Operating Common Carrier (freight forwarder / NVO) — 30 calendar days from receiving VOCC invoice (§ 541.7(b)).
 */
export type FmcBillingPartyType = 'vocc' | 'nvocc'

/**
 * Properly billed party rule under 46 CFR § 541.4:
 * Only the contracting party for whose account ocean transport was provided, OR the consignee
 * (and never both simultaneously, nor an uncontracted trucker/notify party).
 */
export type FmcBilledPartyRole =
  | 'contracting_shipper'
  | 'consignee'
  | 'notify_party'
  | 'trucker_broker'

export interface FmcMandatoryElements {
  /** § 541.6(a): B/L number, container number(s), port of discharge, basis for billed party. */
  hasIdentifyingInfo: boolean
  /** § 541.6(b): Invoice date, due date, allowed free time, free-time start/end, availability/return & billed dates. */
  hasTimingInfo: boolean
  /** § 541.6(c)(1)-(2): Total amount due, applicable tariff/rule, specific daily tier rates applied. */
  hasRateInfo: boolean
  /** § 541.6(c)(3)-(4): Email/phone/portal contact & procedure/timeframe for mitigation, refund, or waiver requests. */
  hasDisputeInfo: boolean
  /** § 541.6(d): Explicit certification that charges comply with FMC rules and billing party did not cause/contribute to charges. */
  hasComplianceCertification: boolean
  /** § 541.4 / § 541.6(a)(4): Single properly billed party (not dual-billed shipper + consignee simultaneously). */
  hasSingleProperParty: boolean
}

export interface FmcComplianceInput {
  enabled: boolean
  billingPartyType: FmcBillingPartyType
  billedPartyRole: FmcBilledPartyRole
  /** Date on which the last D&D charge was incurred (empty return or gate-out for demurrage-only). */
  lastChargeIncurredDate: IsoDate
  /** For NVOCC pass-through billing (§ 541.7(b)): date the NVOCC received the underlying VOCC invoice. */
  voccInvoiceReceivedDate?: IsoDate
  /** Date the carrier or NVOCC issued the D&D invoice to the billed party. */
  invoiceIssueDate: IsoDate
  /** Calendar days granted on the invoice for submitting a mitigation / waiver / refund request (§ 541.8 min 30). */
  disputeWindowDays: number
  elements: FmcMandatoryElements
}

export type FmcFindingSeverity =
  | 'eliminates_obligation'
  | 'procedural_violation'
  | 'incentive_defense'

export interface FmcComplianceFinding {
  id: string
  citation: string
  severity: FmcFindingSeverity
  titleZh: string
  titleEn: string
  detailZh: string
  detailEn: string
}

export type FmcVerdictStatus = 'compliant' | 'mitigation_grounds' | 'obligation_eliminated'

export interface FmcComplianceReport {
  statutoryClockStartDate: IsoDate
  invoiceIssueDate: IsoDate
  daysToInvoice: number
  deadlineDays: 30
  daysOverdue: number
  missingElements: Array<{
    key: keyof FmcMandatoryElements
    citation: string
    labelZh: string
    labelEn: string
  }>
  incentiveExcusedDays: number
  paymentObligationEliminated: boolean
  /** Under 46 CFR § 541.5, failure to comply with § 541.6 or § 541.7 eliminates the billed party's obligation to pay. */
  statutoryWaiverPotentialMinor: number
  verdictStatus: FmcVerdictStatus
  findings: FmcComplianceFinding[]
}

export const FMC_ELEMENT_SPECS: ReadonlyArray<{
  key: keyof FmcMandatoryElements
  citation: string
  labelZh: string
  labelEn: string
}> = [
  {
    key: 'hasIdentifyingInfo',
    citation: '46 CFR § 541.6(a)',
    labelZh: '基础单证信息（提单号、箱号、卸货港及开票对象依据）',
    labelEn: 'Identifying Info (B/L, Container #, POD & Billed-Party Basis)',
  },
  {
    key: 'hasTimingInfo',
    citation: '46 CFR § 541.6(b)',
    labelZh: '关键时间节点（开票日、免用起止日、提柜可用日、还空日及计费明细日）',
    labelEn: 'Timing Info (Invoice/Due Date, Free-Time Window, Availability, Return & Charged Dates)',
  },
  {
    key: 'hasRateInfo',
    citation: '46 CFR § 541.6(c)(1)-(2)',
    labelZh: '费率及阶梯标准（应付总额、适用运价条款与逐日阶梯单价）',
    labelEn: 'Rate Info (Total Due, Applicable Tariff/Rule & Daily Tier Rates)',
  },
  {
    key: 'hasDisputeInfo',
    citation: '46 CFR § 541.6(c)(3)-(4)',
    labelZh: '异议申诉指引（减免/豁免/退费受理邮箱或门户入口及办理流程）',
    labelEn: 'Dispute Channel (Email/Phone/Portal Contact & Waiver/Refund Procedure)',
  },
  {
    key: 'hasComplianceCertification',
    citation: '46 CFR § 541.6(d)',
    labelZh: '法定合规声明（声明费用符合 FMC 规则且非由开票方自身原因导致）',
    labelEn: 'Compliance Certification (FMC Rule Compliance & Non-Contribution Statement)',
  },
  {
    key: 'hasSingleProperParty',
    citation: '46 CFR § 541.4(c)',
    labelZh: '单一受票主体（未同时向发货人与收货人重复开具同一笔 D&D 账单）',
    labelEn: 'Single Billed Party (No Simultaneous Dual-Billing to Shipper & Consignee)',
  },
]

export const DEFAULT_FMC_ELEMENTS: FmcMandatoryElements = {
  hasIdentifyingInfo: true,
  hasTimingInfo: true,
  hasRateInfo: true,
  hasDisputeInfo: true,
  hasComplianceCertification: true,
  hasSingleProperParty: true,
}

/**
 * Derives the date on which the last D&D charge was incurred for 46 CFR § 541.7(a):
 * - For separate Demurrage-only charges (zero chargeable detention days), uses `gateOutFullDate`.
 * - Otherwise uses `emptyReturnDate`.
 */
export function deriveLastChargeDateFromDD(
  input: DDCalculationInput,
  result?: DDCalculationResult | null,
): IsoDate {
  if (
    input.mode === 'separate' &&
    result?.demurrageSummary &&
    result.demurrageSummary.chargeableDays > 0 &&
    (result.detentionSummary?.chargeableDays ?? 0) === 0
  ) {
    return input.gateOutFullDate
  }
  return input.emptyReturnDate
}

export function buildDefaultFmcInput(
  ddInput: DDCalculationInput,
  ddResult?: DDCalculationResult | null,
): FmcComplianceInput {
  const lastDate = deriveLastChargeDateFromDD(ddInput, ddResult)
  return {
    enabled: false,
    billingPartyType: 'vocc',
    billedPartyRole: 'consignee',
    lastChargeIncurredDate: lastDate,
    voccInvoiceReceivedDate: addDays(lastDate, 10),
    invoiceIssueDate: addDays(lastDate, 14),
    disputeWindowDays: 30,
    elements: { ...DEFAULT_FMC_ELEMENTS },
  }
}

export function buildOverdueSampleFmcInput(
  ddInput: DDCalculationInput,
  ddResult?: DDCalculationResult | null,
): FmcComplianceInput {
  const lastDate = deriveLastChargeDateFromDD(ddInput, ddResult)
  return {
    enabled: true,
    billingPartyType: 'vocc',
    billedPartyRole: 'consignee',
    lastChargeIncurredDate: lastDate,
    voccInvoiceReceivedDate: addDays(lastDate, 12),
    invoiceIssueDate: addDays(lastDate, 38),
    disputeWindowDays: 15,
    elements: {
      hasIdentifyingInfo: true,
      hasTimingInfo: true,
      hasRateInfo: true,
      hasDisputeInfo: true,
      hasComplianceCertification: false,
      hasSingleProperParty: true,
    },
  }
}

/**
 * Evaluates a Demurrage & Detention invoice against US FMC Final Rule 46 CFR Part 541 (OSRA 2022)
 * and the Interpretive Rule Incentive Principle (46 CFR § 545.5) using pure UTC calendar arithmetic.
 */
export function evaluateFmcCompliance(
  input: FmcComplianceInput,
  context?: {
    ddResult?: DDCalculationResult | null
    billedTotalMinor?: number
    currency?: CurrencyCode
  },
): FmcComplianceReport {
  const findings: FmcComplianceFinding[] = []
  const ccy = context?.currency ?? context?.ddResult?.currency ?? 'USD'
  const billedMinor = Math.max(
    0,
    context?.billedTotalMinor ??
      context?.ddResult?.billedTotalMinor ??
      context?.ddResult?.strictTotalMinor ??
      0,
  )

  const statutoryClockStartDate =
    input.billingPartyType === 'nvocc' && input.voccInvoiceReceivedDate
      ? input.voccInvoiceReceivedDate
      : input.lastChargeIncurredDate

  const daysToInvoice = diffDays(statutoryClockStartDate, input.invoiceIssueDate)
  const deadlineDays = 30 as const
  const daysOverdue = Math.max(0, daysToInvoice - deadlineDays)

  // 1. 30-Calendar-Day Invoicing Deadline (46 CFR § 541.7 & § 541.5)
  if (daysOverdue > 0) {
    const isNvocc = input.billingPartyType === 'nvocc'
    const citation = isNvocc ? '46 CFR § 541.7(b) & § 541.5' : '46 CFR § 541.7(a) & § 541.5'
    findings.push({
      id: 'FMC_541_7_LATE_INVOICE',
      citation,
      severity: 'eliminates_obligation',
      titleZh: `超出 30 日法定开票期限（延迟 ${daysOverdue} 天，共 ${daysToInvoice} 天）`,
      titleEn: `Exceeds 30-Calendar-Day Statutory Invoicing Deadline (+${daysOverdue}d Late, ${daysToInvoice}d Elapsed)`,
      detailZh: isNvocc
        ? `NVOCC/货代自收到船东账单日（${statutoryClockStartDate}）起至签发本账单日（${input.invoiceIssueDate}）已历经 ${daysToInvoice} 个自然日，超出 46 CFR § 541.7(b) 规定的 30 日上限 ${daysOverdue} 天。依据 § 541.5，逾期开票依法免除受票方对该笔账单的付款义务。`
        : `船东自最后计费发生日（${statutoryClockStartDate}）起至签发本账单日（${input.invoiceIssueDate}）已历经 ${daysToInvoice} 个自然日，超出 46 CFR § 541.7(a) 规定的 30 日上限 ${daysOverdue} 天。依据 § 541.5，逾期开票依法免除受票方对该笔账单的付款义务。`,
      detailEn: isNvocc
        ? `NVOCC issued the invoice on ${input.invoiceIssueDate}, ${daysToInvoice} calendar days after receiving the VOCC invoice (${statutoryClockStartDate}) — exceeding the 30-day statutory deadline under 46 CFR § 541.7(b) by ${daysOverdue} day(s). Pursuant to 46 CFR § 541.5, the billed party's obligation to pay is eliminated.`
        : `Carrier issued the invoice on ${input.invoiceIssueDate}, ${daysToInvoice} calendar days after the last charge was incurred (${statutoryClockStartDate}) — exceeding the 30-day statutory deadline under 46 CFR § 541.7(a) by ${daysOverdue} day(s). Pursuant to 46 CFR § 541.5, the billed party's obligation to pay is eliminated.`,
    })
  }

  // 2. Properly Billed Party Rule (46 CFR § 541.4)
  if (input.billedPartyRole === 'notify_party' || input.billedPartyRole === 'trucker_broker') {
    const roleLabelZh =
      input.billedPartyRole === 'trucker_broker' ? '拖车行 / 报关行' : '通知方 (Notify Party)'
    const roleLabelEn =
      input.billedPartyRole === 'trucker_broker'
        ? 'Motor Carrier / Customs Broker'
        : 'Notify Party'
    findings.push({
      id: 'FMC_541_4_IMPROPER_PARTY',
      citation: '46 CFR § 541.4 & § 541.5',
      severity: 'eliminates_obligation',
      titleZh: `不适格受票主体（向${roleLabelZh}开具 D&D 账单）`,
      titleEn: `Improperly Billed Party (${roleLabelEn})`,
      detailZh: `依据 46 CFR § 541.4，船东/NVOCC 仅可向「订舱签约主体」或「提单收货人（Consignee）」开具滞港滞箱费账单，严禁向无海运合同关系的${roleLabelZh}主张付款。该账单主体违规，依法免除付款义务。`,
      detailEn: `Under 46 CFR § 541.4, a D&D invoice may only be issued to the contracting party for whose account ocean transportation was provided, or the consignee — never to an uncontracted ${roleLabelEn}. This billing violates § 541.4 and eliminates payment obligation.`,
    })
  }

  // 3. Mandatory Statutory Invoice Elements (46 CFR § 541.6 & § 541.5)
  const missingElements = FMC_ELEMENT_SPECS.filter((spec) => !input.elements[spec.key])
  if (missingElements.length > 0) {
    const citations = missingElements.map((m) => m.citation).join(', ')
    const labelsZh = missingElements.map((m) => m.labelZh).join('；')
    const labelsEn = missingElements.map((m) => m.labelEn).join('; ')
    findings.push({
      id: 'FMC_541_6_MISSING_ELEMENTS',
      citation: `${citations} & § 541.5`,
      severity: 'eliminates_obligation',
      titleZh: `缺失 ${missingElements.length} 项法定必填账单要件`,
      titleEn: `Missing ${missingElements.length} Mandatory Statutory Invoice Element(s)`,
      detailZh: `账单缺少 46 CFR § 541.6 强制要求的必要信息：${labelsZh}。依据 46 CFR § 541.5，账单遗漏法定必备要件时，受票方依法不承担付款义务，直至开票方在法定时限内补正重开。`,
      detailEn: `Invoice omits mandatory disclosures required by 46 CFR § 541.6: ${labelsEn}. Pursuant to 46 CFR § 541.5, failure to include any required § 541.6 element eliminates any obligation of the billed party to pay the applicable charge.`,
    })
  }

  // 4. Minimum 30-Day Mitigation / Waiver Request Window (46 CFR § 541.8(a))
  if (input.disputeWindowDays < 30) {
    findings.push({
      id: 'FMC_541_8_DISPUTE_WINDOW',
      citation: '46 CFR § 541.8(a)',
      severity: 'procedural_violation',
      titleZh: `异议申诉窗口不足法定 30 日（账单仅给 ${input.disputeWindowDays} 天）`,
      titleEn: `Dispute/Waiver Window Below 30-Day Statutory Minimum (${input.disputeWindowDays}d Given)`,
      detailZh: `46 CFR § 541.8(a) 规定开票方必须给予受票方至少 30 个自然日用于提交费用减免、退费或豁免申请（且开票方须在 30 日内书面答复）。账单载明的 ${input.disputeWindowDays} 天期限无效，受票方仍享有完整 30 日法定申诉权。`,
      detailEn: `46 CFR § 541.8(a) mandates at least 30 calendar days from invoice issuance for the billed party to request fee mitigation, refund, or waiver. The stated ${input.disputeWindowDays}-day limit is non-compliant; the full 30-day statutory window applies.`,
    })
  }

  // 5. Incentive Principle Defense (46 CFR § 545.5) linked to D&D Calendar
  const unavailableDays =
    (context?.ddResult?.combinedSummary?.unavailablePreClockDays ?? 0) +
    (context?.ddResult?.demurrageSummary?.unavailablePreClockDays ?? 0) +
    (context?.ddResult?.detentionSummary?.unavailablePreClockDays ?? 0)
  const disputedDays =
    (context?.ddResult?.combinedSummary?.disputedExcusedDays ?? 0) +
    (context?.ddResult?.demurrageSummary?.disputedExcusedDays ?? 0) +
    (context?.ddResult?.detentionSummary?.disputedExcusedDays ?? 0)
  const incentiveExcusedDays = unavailableDays + disputedDays

  if (incentiveExcusedDays > 0) {
    const savingsText =
      context?.ddResult && context.ddResult.disputeSavingsMinor > 0
        ? `（对应减免约 ${formatMoney(context.ddResult.disputeSavingsMinor, ccy)}）`
        : ''
    findings.push({
      id: 'FMC_545_5_INCENTIVE_PRINCIPLE',
      citation: '46 CFR § 545.5',
      severity: 'incentive_defense',
      titleZh: `命中「激励原则」不可归责免责日（共 ${incentiveExcusedDays} 天）`,
      titleEn: `Incentive Principle Mitigation Grounds (${incentiveExcusedDays} Non-Fault Day(s))`,
      detailZh: `本柜存在 ${unavailableDays} 天码头未开放提柜日与 ${disputedDays} 天不可归责抗辩日（无预约槽位/码头关闭/拥堵罢工等）${savingsText}。依据 FMC 解释性规则 46 CFR § 545.5，当滞期费无法起到激励货主提柜或还箱的客观作用时，继续计费违背合理性原则，应予减免。`,
      detailEn: `Container experienced ${unavailableDays} unavailable pre-clock day(s) and ${disputedDays} non-fault excusable day(s) (no terminal appointment, closure, congestion, etc.). Under the FMC Incentive Principle (46 CFR § 545.5), assessing D&D when cargo cannot be retrieved or empty containers cannot be returned fails to incentivize freight fluidity and warrants waiver.`,
    })
  }

  const paymentObligationEliminated = findings.some((f) => f.severity === 'eliminates_obligation')
  const verdictStatus: FmcVerdictStatus = paymentObligationEliminated
    ? 'obligation_eliminated'
    : findings.length > 0
      ? 'mitigation_grounds'
      : 'compliant'

  return {
    statutoryClockStartDate,
    invoiceIssueDate: input.invoiceIssueDate,
    daysToInvoice,
    deadlineDays,
    daysOverdue,
    missingElements,
    incentiveExcusedDays,
    paymentObligationEliminated,
    statutoryWaiverPotentialMinor: paymentObligationEliminated ? billedMinor : 0,
    verdictStatus,
    findings,
  }
}
