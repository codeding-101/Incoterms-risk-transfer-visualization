import type { CurrencyCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import type { BatchSoaAuditReport } from './batchAudit'
import { computeCurrencyBreakdown } from './currencyBreakdown'
import type { AuditReport, BillLineItem, ShipmentContext } from './types'

export interface WireTransferInstruction {
  currency: CurrencyCode
  lineCount: number
  shipmentRefs: string[]
  /** Approved payable amount in `currency` minor units for direct original-currency wiring. */
  wirePayableMinor: number
  /** Approved payable equivalent in `settlementCurrency` minor units. */
  settlementPayableMinor: number
  /** Original forwarder-billed settlement total for lines in this currency. */
  settlementBilledMinor: number
  /** Hidden FX markup saved in `settlementCurrency` minor units by paying in original currency. */
  fxMarkupSavedMinor: number
  weightedBilledFxRate: number
  benchmarkFxRate: number
  /** Estimated bank SWIFT wire fee in `settlementCurrency` minor units (0 for local settlement currency). */
  estimatedBankWireFeeMinor: number
  /** `fxMarkupSavedMinor - estimatedBankWireFeeMinor` (in settlementCurrency minor units). */
  netDirectWireBenefitMinor: number
  /** Recommends `wire_direct` when same currency or FX savings beat SWIFT bank fees; otherwise `settle_local`. */
  recommendation: 'wire_direct' | 'settle_local'
}

export interface PaymentAuthorizationSummary {
  scope: 'single' | 'soa'
  beneficiaryName: string
  shipmentRefs: string[]
  settlementCurrency: CurrencyCode
  totalBilledSettlementMinor: number
  totalAuditDeductionMinor: number
  totalApprovedPayableMinor: number
  totalGrossFxMarkupSavedMinor: number
  totalEstimatedWireFeesMinor: number
  netDirectWireSavingsMinor: number
  wires: WireTransferInstruction[]
  evidenceStamp: AuditEvidenceStamp
}

/**
 * Builds a single-shipment Multi-Currency Treasury Wire Authorization using exact BigInt math,
 * comparing direct foreign-currency wiring (net of SWIFT bank fees) against forwarder FX conversion.
 */
export function buildSingleBillPaymentInstruction(params: {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  /** Estimated bank wire fee per foreign-currency SWIFT transfer, expressed in settlementCurrency major units (default 180 CNY / 25 USD eq). */
  foreignWireFeeInSettlementMajor?: number
}): PaymentAuthorizationSummary {
  const { shipment, billItems, report } = params
  const ccy = report.settlementCurrency
  const breakdown = computeCurrencyBreakdown(shipment, billItems, report)
  const defaultFeeMajor = ccy === 'CNY' ? 180 : ccy === 'JPY' ? 3500 : 25
  const foreignWireFeeMinor = Math.max(
    0,
    toMinor(params.foreignWireFeeInSettlementMajor ?? defaultFeeMajor, ccy),
  )

  const ref = shipment.shipmentRef?.trim() || 'N/A'
  let totalEstimatedWireFeesMinor = 0
  let totalGrossFxMarkupSavedMinor = 0

  const wires: WireTransferInstruction[] = breakdown.rows
    .filter((r) => r.settlementPayableMinor > 0 || r.suggestedOriginalPayableMinor > 0)
    .map((r) => {
      const isForeign = r.currency !== ccy
      const feeMinor = isForeign ? foreignWireFeeMinor : 0
      const netBenefit = isForeign ? r.fxMarkupLossMinor - feeMinor : 0
      const recommendation: WireTransferInstruction['recommendation'] =
        !isForeign || netBenefit > 0 ? 'wire_direct' : 'settle_local'

      if (isForeign && recommendation === 'wire_direct') {
        totalEstimatedWireFeesMinor += feeMinor
        totalGrossFxMarkupSavedMinor += r.fxMarkupLossMinor
      }

      return {
        currency: r.currency,
        lineCount: r.lineCount,
        shipmentRefs: [ref],
        wirePayableMinor: r.suggestedOriginalPayableMinor,
        settlementPayableMinor: r.settlementPayableMinor,
        settlementBilledMinor: r.settlementBilledMinor,
        fxMarkupSavedMinor: r.fxMarkupLossMinor,
        weightedBilledFxRate: r.weightedBilledFxRate,
        benchmarkFxRate: r.benchmarkFxRate,
        estimatedBankWireFeeMinor: feeMinor,
        netDirectWireBenefitMinor: netBenefit,
        recommendation,
      }
    })

  const netDirectWireSavingsMinor = Math.max(
    0,
    totalGrossFxMarkupSavedMinor - totalEstimatedWireFeesMinor,
  )

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'treasury_payment_instruction',
    scope: 'single',
    shipmentRefs: [ref],
    settlementCurrency: ccy,
    totalApprovedPayableMinor: report.auditedPayableMinor,
    wires: wires.map((w) => `${w.currency}:${w.wirePayableMinor}:${w.recommendation}`),
  })

  return {
    scope: 'single',
    beneficiaryName: shipment.forwarderName?.trim() || 'Forwarder / Logistics Vendor',
    shipmentRefs: [ref],
    settlementCurrency: ccy,
    totalBilledSettlementMinor: report.totalBilledMinor,
    totalAuditDeductionMinor: report.totalHardDisputedMinor,
    totalApprovedPayableMinor: report.auditedPayableMinor,
    totalGrossFxMarkupSavedMinor,
    totalEstimatedWireFeesMinor,
    netDirectWireSavingsMinor,
    wires,
    evidenceStamp,
  }
}

/**
 * Consolidates an entire audited Monthly SOA batch into unified per-currency bank wire instructions
 * (1 wire per currency for all B/Ls in the month, maximizing FX markup savings vs SWIFT fees).
 */
export function buildSoaBatchPaymentInstruction(params: {
  batch: BatchSoaAuditReport
  forwarderName: string
  foreignWireFeeInSettlementMajor?: number
}): PaymentAuthorizationSummary {
  const { batch, forwarderName } = params
  const ccy = batch.settlementCurrency
  const defaultFeeMajor = ccy === 'CNY' ? 180 : ccy === 'JPY' ? 3500 : 25
  const foreignWireFeeMinor = Math.max(
    0,
    toMinor(params.foreignWireFeeInSettlementMajor ?? defaultFeeMajor, ccy),
  )

  const bucketMap = new Map<
    CurrencyCode,
    {
      lineCount: number
      refs: Set<string>
      wirePayableMinor: number
      settlementPayableMinor: number
      settlementBilledMinor: number
      fxMarkupSavedMinor: number
      fxWeightNum: number
      fxWeightDen: number
      benchmarkFxRate: number
    }
  >()

  const allRefs: string[] = []
  for (const s of batch.shipments) {
    allRefs.push(s.blNo)
    const bd = computeCurrencyBreakdown(s.shipment, s.billItems, s.report)
    for (const r of bd.rows) {
      if (r.settlementPayableMinor <= 0 && r.suggestedOriginalPayableMinor <= 0) continue
      const acc = bucketMap.get(r.currency) ?? {
        lineCount: 0,
        refs: new Set<string>(),
        wirePayableMinor: 0,
        settlementPayableMinor: 0,
        settlementBilledMinor: 0,
        fxMarkupSavedMinor: 0,
        fxWeightNum: 0,
        fxWeightDen: 0,
        benchmarkFxRate: r.benchmarkFxRate,
      }
      acc.lineCount += r.lineCount
      acc.refs.add(s.blNo)
      acc.wirePayableMinor += r.suggestedOriginalPayableMinor
      acc.settlementPayableMinor += r.settlementPayableMinor
      acc.settlementBilledMinor += r.settlementBilledMinor
      acc.fxMarkupSavedMinor += r.fxMarkupLossMinor
      acc.fxWeightNum += r.weightedBilledFxRate * Math.max(1, r.originalBilledMinor)
      acc.fxWeightDen += Math.max(1, r.originalBilledMinor)
      bucketMap.set(r.currency, acc)
    }
  }

  let totalEstimatedWireFeesMinor = 0
  let totalGrossFxMarkupSavedMinor = 0

  const wires: WireTransferInstruction[] = Array.from(bucketMap.entries())
    .map(([currency, acc]) => {
      const isForeign = currency !== ccy
      const feeMinor = isForeign ? foreignWireFeeMinor : 0
      const netBenefit = isForeign ? acc.fxMarkupSavedMinor - feeMinor : 0
      const recommendation: WireTransferInstruction['recommendation'] =
        !isForeign || netBenefit > 0 ? 'wire_direct' : 'settle_local'

      if (isForeign && recommendation === 'wire_direct') {
        totalEstimatedWireFeesMinor += feeMinor
        totalGrossFxMarkupSavedMinor += acc.fxMarkupSavedMinor
      }

      return {
        currency,
        lineCount: acc.lineCount,
        shipmentRefs: Array.from(acc.refs),
        wirePayableMinor: acc.wirePayableMinor,
        settlementPayableMinor: acc.settlementPayableMinor,
        settlementBilledMinor: acc.settlementBilledMinor,
        fxMarkupSavedMinor: acc.fxMarkupSavedMinor,
        weightedBilledFxRate:
          !isForeign
            ? 1
            : acc.fxWeightDen > 0
              ? Number((acc.fxWeightNum / acc.fxWeightDen).toFixed(4))
              : acc.benchmarkFxRate,
        benchmarkFxRate: acc.benchmarkFxRate,
        estimatedBankWireFeeMinor: feeMinor,
        netDirectWireBenefitMinor: netBenefit,
        recommendation,
      }
    })
    .sort((a, b) => b.settlementPayableMinor - a.settlementPayableMinor)

  const netDirectWireSavingsMinor = Math.max(
    0,
    totalGrossFxMarkupSavedMinor - totalEstimatedWireFeesMinor,
  )

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'treasury_payment_instruction',
    scope: 'soa',
    shipmentRefs: allRefs,
    settlementCurrency: ccy,
    totalApprovedPayableMinor: batch.auditedPayableMinor,
    wires: wires.map((w) => `${w.currency}:${w.wirePayableMinor}:${w.recommendation}`),
  })

  return {
    scope: 'soa',
    beneficiaryName: forwarderName || 'Monthly SOA Forwarder',
    shipmentRefs: allRefs,
    settlementCurrency: ccy,
    totalBilledSettlementMinor: batch.totalBilledMinor,
    totalAuditDeductionMinor: batch.totalHardDisputedMinor,
    totalApprovedPayableMinor: batch.auditedPayableMinor,
    totalGrossFxMarkupSavedMinor,
    totalEstimatedWireFeesMinor,
    netDirectWireSavingsMinor,
    wires,
    evidenceStamp,
  }
}

/**
 * Generates a concise bilingual Treasury Bank Wire Payment Authorization text for ERP / OA approval.
 */
export function buildPaymentInstructionText(
  summary: PaymentAuthorizationSummary,
  meta: { payerCompany?: string; bankAccountNote?: string; locale: 'zh' | 'en' },
): string {
  const isZh = meta.locale === 'zh'
  const ccy = summary.settlementCurrency
  const lines: string[] = []

  lines.push(
    isZh
      ? `【财务多币种付汇核准指令单 / Treasury Wire Authorization】`
      : `[TREASURY MULTI-CURRENCY WIRE PAYMENT AUTHORIZATION]`,
  )
  lines.push(
    isZh
      ? `付款主体：${meta.payerCompany || '本司财务部'} ｜ 收款货代：${summary.beneficiaryName}`
      : `Payer: ${meta.payerCompany || 'Finance / Treasury'} | Beneficiary: ${summary.beneficiaryName}`,
  )
  lines.push(
    isZh
      ? `涵盖单号（${summary.shipmentRefs.length} 票）：${summary.shipmentRefs.join(', ')}`
      : `Covered Ref(s) (${summary.shipmentRefs.length}): ${summary.shipmentRefs.join(', ')}`,
  )
  if (meta.bankAccountNote?.trim()) {
    lines.push(
      isZh
        ? `收款银行/账号备注：${meta.bankAccountNote.trim()}`
        : `Beneficiary Bank / Account: ${meta.bankAccountNote.trim()}`,
    )
  }
  lines.push('')
  lines.push(
    isZh
      ? `账单原列总额：${formatMoney(summary.totalBilledSettlementMinor, ccy)} ｜ 审计核减：−${formatMoney(summary.totalAuditDeductionMinor, ccy)} ｜ 核准应付折合：${formatMoney(summary.totalApprovedPayableMinor, ccy)}`
      : `Invoiced: ${formatMoney(summary.totalBilledSettlementMinor, ccy)} | Audited Deductions: -${formatMoney(summary.totalAuditDeductionMinor, ccy)} | Approved Payable: ${formatMoney(summary.totalApprovedPayableMinor, ccy)}`,
  )
  if (summary.netDirectWireSavingsMinor > 0) {
    lines.push(
      isZh
        ? `★ 按原币分笔直付可避开货代隐性汇差 ${formatMoney(summary.totalGrossFxMarkupSavedMinor, ccy)}，扣除预估银行电汇费 ${formatMoney(summary.totalEstimatedWireFeesMinor, ccy)}，净省汇损 ${formatMoney(summary.netDirectWireSavingsMinor, ccy)}。`
        : `* Direct original-currency wiring avoids ${formatMoney(summary.totalGrossFxMarkupSavedMinor, ccy)} FX markup; net savings after ${formatMoney(summary.totalEstimatedWireFeesMinor, ccy)} SWIFT fees: ${formatMoney(summary.netDirectWireSavingsMinor, ccy)}.`,
    )
  }
  lines.push('')
  lines.push(isZh ? '【分币种银行付款明细】' : '[Per-Currency Bank Wire Schedule]')
  for (const w of summary.wires) {
    const action =
      w.recommendation === 'wire_direct'
        ? isZh
          ? '建议原币直付'
          : 'WIRE DIRECT'
        : isZh
          ? '改按本币合并付（汇差小于电汇费）'
          : 'SETTLE IN LOCAL CCY (FX < WIRE FEE)'
    lines.push(
      `  - ${w.currency} (${w.lineCount} lines): ${formatMoney(w.wirePayableMinor, w.currency)} [eq. ${formatMoney(w.settlementPayableMinor, ccy)}] — ${action}`,
    )
  }
  lines.push('')
  lines.push(`Local SHA-256 Digest: ${summary.evidenceStamp.shortCode} (FreightLint Local-First)`)
  return lines.join('\n')
}
