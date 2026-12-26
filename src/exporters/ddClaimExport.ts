import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import type { DDBatchSummary } from '@/domain/dd/ddBatchCalculator'
import { getDisputeReasonMeta } from '@/domain/dd/ddTemplates'
import type { FmcComplianceReport } from '@/domain/dd/fmcCompliance'
import { formatMoney } from '@/domain/primitives/money'
import type { ExportLanguage } from './disputeSheet'

export interface DDClaimLetterTextOptions {
  language: ExportLanguage
  mode: 'single' | 'batch'
  input: DDCalculationInput
  singleResult: DDCalculationResult | null
  batchSummary: DDBatchSummary | null
  fmcReport: FmcComplianceReport | null
  templateName?: string
  referenceNo?: string
  carrierName?: string
  companyName?: string
  contactName?: string
}

/**
 * Generates a formal bilingual / Chinese / English carrier D&D Waiver & Mitigation Request email
 * incorporating exact UTC day-by-day disputed dates and optional US FMC 46 CFR Part 541 citations.
 */
export function buildDDClaimLetterText(opts: DDClaimLetterTextOptions): string {
  const {
    language,
    mode,
    input,
    singleResult,
    batchSummary,
    fmcReport,
    templateName,
    referenceNo,
    carrierName,
    companyName,
    contactName,
  } = opts
  const isEn = language === 'en'
  const isBi = language === 'bilingual'
  const ccy = input.currency
  const today = new Date().toISOString().slice(0, 10)
  const lines: string[] = []

  const invoicedMinor =
    mode === 'batch' && batchSummary
      ? batchSummary.totalBilledMinor
      : singleResult?.billedTotalMinor ?? singleResult?.strictTotalMinor ?? 0
  const auditedMinor =
    mode === 'batch' && batchSummary
      ? batchSummary.totalAuditedMinor
      : singleResult?.auditedTotalMinor ?? 0
  const requestedWaiverMinor = fmcReport?.paymentObligationEliminated
    ? invoicedMinor
    : Math.max(0, invoicedMinor - auditedMinor)
  const netPayableMinor = Math.max(0, invoicedMinor - requestedWaiverMinor)

  if (isEn) {
    lines.push(
      `Subject: Formal Request for Demurrage & Detention (D&D) Mitigation / Waiver${referenceNo ? ` — Ref: ${referenceNo}` : ''}`,
    )
    lines.push('')
    lines.push(`Dear ${carrierName?.trim() || 'Carrier / Terminal Billing & Dispute Team'},`)
    lines.push('')
    lines.push(
      `We have audited the Demurrage & Detention (D&D) billing${templateName ? ` under ${templateName}` : ''} (${mode === 'batch' && batchSummary ? `${batchSummary.containerCount} container(s)` : `${input.containerCount} container(s)`}) using pure UTC calendar arithmetic and hereby submit this formal fee mitigation / waiver request.`,
    )
  } else if (isBi) {
    lines.push(
      `主题 / Subject: 滞港滞箱费 (D&D) 逐日核算与减免豁免申请函 / Formal D&D Waiver & Mitigation Request${referenceNo ? ` (${referenceNo})` : ''}`,
    )
    lines.push('')
    lines.push(`致 ${carrierName?.trim() || '贵司船东 / 码头结算与客服团队'} / Dear Billing & Dispute Team：`)
    lines.push('')
    lines.push(
      `我司已按适用费率条款${templateName ? `（${templateName}）` : ''}对本票集装箱 D&D 账单完成逐日 UTC 日历精算与合规复核，现正式提请费项减免 / 豁免并请开具更正账单 (Credit Note)。`,
    )
  } else {
    lines.push(
      `主题：滞港滞箱费 (D&D) 逐日核算与减免豁免申请函${referenceNo ? ` — 单号 ${referenceNo}` : ''}`,
    )
    lines.push('')
    lines.push(`致 ${carrierName?.trim() || '贵司船东 / 码头结算与客服团队'}：`)
    lines.push('')
    lines.push(
      `我司已依据适用免箱与阶梯费率规则${templateName ? `（${templateName}）` : ''}对本票 D&D 账单完成逐日 UTC 日历精算复核，现正式提出减免 / 豁免异议如下：`,
    )
  }

  lines.push('')
  lines.push(isEn ? '1. Financial Summary' : isBi ? '一、财务核减汇总 / Financial Summary' : '一、财务核减汇总')
  lines.push(`- ${isEn ? 'Audit Date' : '核算日期'}: ${today}`)
  if (referenceNo) lines.push(`- ${isEn ? 'B/L / Invoice Ref' : '提单 / 账单号'}: ${referenceNo}`)
  lines.push(`- ${isEn ? 'Invoiced D&D Amount' : '账单实列金额'}: ${formatMoney(invoicedMinor, ccy)}`)
  lines.push(
    `- ${isEn ? 'Requested Waiver / Credit' : '主张减免 / 豁免金额'}: -${formatMoney(requestedWaiverMinor, ccy)}`,
  )
  lines.push(
    `- ${isEn ? 'Net Approved Payable' : '我方核定净应付'}: ${formatMoney(netPayableMinor, ccy)}`,
  )

  if (fmcReport && fmcReport.findings.length > 0) {
    lines.push('')
    lines.push(
      isEn
        ? '2. US FMC 46 CFR Part 541 / § 545.5 Statutory Compliance Basis'
        : isBi
          ? '二、美国 FMC 46 CFR Part 541 / § 545.5 法定合规抗辩依据 / Statutory Compliance Basis'
          : '二、美国 FMC 46 CFR Part 541 / § 545.5 法定合规抗辩依据',
    )
    if (fmcReport.paymentObligationEliminated) {
      lines.push(
        isEn
          ? '-> STATUTORY VERDICT: Pursuant to 46 CFR § 541.5, non-compliance with Part 541 eliminates the billed party’s statutory obligation to pay the disputed D&D charges.'
          : '-> 法定结论：依据 46 CFR § 541.5，因账单违反 Part 541 强制性开票期限、主体或必备要件规定，受票方依法免除该笔 D&D 付款义务。',
      )
    }
    fmcReport.findings.forEach((f, idx) => {
      lines.push(
        `  ${idx + 1}. [${f.citation}] ${isEn ? f.titleEn : isBi ? `${f.titleZh} / ${f.titleEn}` : f.titleZh}`,
      )
      lines.push(`     ${isEn ? f.detailEn : f.detailZh}`)
    })
  }

  lines.push('')
  if (mode === 'batch' && batchSummary) {
    lines.push(
      isEn
        ? `3. Multi-Container Reconciliation (${batchSummary.containerCount} Container(s))`
        : isBi
          ? `三、多柜逐箱核算明细 / Multi-Container Schedule (${batchSummary.containerCount} 箱)`
          : `三、多柜逐箱核算明细（共 ${batchSummary.containerCount} 箱）`,
    )
    batchSummary.containers.forEach((c, idx) => {
      lines.push(
        `  ${idx + 1}. ${c.row.containerNo} (${c.row.dischargeDate} -> ${c.row.gateOutFullDate} -> ${c.row.emptyReturnDate}): ` +
          `${isEn ? 'Invoiced' : '账单'} ${formatMoney(c.billedMinor, ccy)} | ` +
          `${isEn ? 'Audited' : '核定'} ${formatMoney(c.auditedMinor, ccy)} | ` +
          `${isEn ? 'Waiver' : '核减'} -${formatMoney(c.recoverableMinor, ccy)}`,
      )
    })
  } else if (singleResult) {
    const excusedDays = singleResult.days.filter(
      (d) => d.status === 'disputed_excused' || d.status === 'unavailable_pre_clock',
    )
    lines.push(
      isEn
        ? `3. Key Dates & Excusable Days (${input.dischargeDate} -> ${input.gateOutFullDate} -> ${input.emptyReturnDate})`
        : isBi
          ? `三、关键节点与免责抗辩日清单 / Key Dates & Excusable Days (${input.dischargeDate} -> ${input.gateOutFullDate} -> ${input.emptyReturnDate})`
          : `三、关键时间节点与免责抗辩日清单（${input.dischargeDate} → ${input.gateOutFullDate} → ${input.emptyReturnDate}）`,
    )
    if (excusedDays.length === 0) {
      lines.push(
        isEn
          ? '  - All calendar calculations follow the published free-time & tier schedule.'
          : '  - 本次核算严格依据公开免箱期与阶梯费率逐日验算。',
      )
    } else {
      excusedDays.forEach((d, idx) => {
        const reasonMeta = d.disputeReason ? getDisputeReasonMeta(d.disputeReason) : null
        const label =
          d.status === 'unavailable_pre_clock'
            ? isEn
              ? 'Container Unavailable at Terminal (Pre-Clock)'
              : '码头未开放提柜（不计入免箱/滞期）'
            : reasonMeta
              ? isEn
                ? reasonMeta.labelEn
                : reasonMeta.labelZh
              : isEn
                ? 'Non-Fault Excusable Day'
                : '不可归责抗辩日'
        lines.push(
          `  ${idx + 1}. ${d.date} [${d.phase.toUpperCase()}] — ${label}${d.disputeNote ? ` (${d.disputeNote})` : ''}`,
        )
      })
    }
  }

  lines.push('')
  lines.push(
    isEn
      ? 'Please confirm waiver approval and issue a revised invoice / Credit Note within the 30-day statutory resolution window (46 CFR § 541.8).'
      : '请贵司复核上述逐日核算与依据，尽快确认减免并出具更正账单 / Credit Note，谢谢配合！',
  )
  if (companyName?.trim() || contactName?.trim()) {
    lines.push('')
    if (companyName?.trim()) lines.push(companyName.trim())
    if (contactName?.trim()) lines.push(contactName.trim())
  }
  return lines.join('\n')
}
