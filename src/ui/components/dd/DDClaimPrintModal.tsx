import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Download, FileText, Printer, ShieldCheck, X } from 'lucide-react'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import type { DDBatchSummary } from '@/domain/dd/ddBatchCalculator'
import {
  buildBatchDDHtmlReport,
  buildSingleDDHtmlReport,
} from '@/domain/dd/ddHtmlReportExporter'
import { getDisputeReasonMeta } from '@/domain/dd/ddTemplates'
import type { FmcComplianceReport } from '@/domain/dd/fmcCompliance'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { validateIsoContainerNo } from '@/domain/primitives/isoContainer'
import { formatMoney } from '@/domain/primitives/money'
import type { ExportLanguage } from '@/exporters/disputeSheet'
import { buildDDClaimLetterText } from '@/exporters/ddClaimExport'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../../i18n'

const LETTERHEAD_KEY = 'freightlint.letterhead.v1'

function loadLetterhead(): { companyName: string; contactName: string } {
  try {
    const raw = localStorage.getItem(LETTERHEAD_KEY)
    if (!raw) return { companyName: '', contactName: '' }
    const parsed = JSON.parse(raw) as Partial<{ companyName: string; contactName: string }>
    return {
      companyName: typeof parsed.companyName === 'string' ? parsed.companyName : '',
      contactName: typeof parsed.contactName === 'string' ? parsed.contactName : '',
    }
  } catch {
    return { companyName: '', contactName: '' }
  }
}

interface DDClaimPrintModalProps {
  locale: Locale
  workMode: 'single' | 'batch'
  input: DDCalculationInput
  singleResult: DDCalculationResult | null
  batchSummary: DDBatchSummary | null
  fmcReport: FmcComplianceReport | null
  activeTemplateName?: string
  defaultReferenceNo?: string
  onClose: () => void
}

export function DDClaimPrintModal({
  locale,
  workMode,
  input,
  singleResult,
  batchSummary,
  fmcReport,
  activeTemplateName,
  defaultReferenceNo = '',
  onClose,
}: DDClaimPrintModalProps) {
  const [language, setLanguage] = useState<ExportLanguage>(locale === 'en' ? 'en' : 'zh')
  const [letterhead, setLetterhead] = useState<{ companyName: string; contactName: string }>(() =>
    loadLetterhead(),
  )
  const [carrierName, setCarrierName] = useState(activeTemplateName ?? '')
  const [referenceNo, setReferenceNo] = useState(defaultReferenceNo)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const updateLetterhead = (patch: Partial<{ companyName: string; contactName: string }>) => {
    setLetterhead((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(LETTERHEAD_KEY, JSON.stringify(next))
      } catch {
        // ignore quota errors
      }
      return next
    })
  }

  const isEn = language === 'en'
  const isBi = language === 'bilingual'
  const ccy = input.currency
  const today = new Date().toISOString().slice(0, 10)

  const invoicedMinor =
    workMode === 'batch' && batchSummary
      ? batchSummary.totalBilledMinor
      : singleResult?.billedTotalMinor ?? singleResult?.strictTotalMinor ?? 0
  const auditedMinor =
    workMode === 'batch' && batchSummary
      ? batchSummary.totalAuditedMinor
      : singleResult?.auditedTotalMinor ?? 0
  const statutoryEliminated = Boolean(fmcReport?.paymentObligationEliminated)
  const requestedWaiverMinor = statutoryEliminated
    ? invoicedMinor
    : Math.max(0, invoicedMinor - auditedMinor)
  const netPayableMinor = Math.max(0, invoicedMinor - requestedWaiverMinor)
  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'dd_waiver_claim',
    workMode,
    currency: ccy,
    dischargeDate: input.dischargeDate,
    gateOutFullDate: input.gateOutFullDate,
    emptyReturnDate: input.emptyReturnDate,
    invoicedMinor,
    requestedWaiverMinor,
    netPayableMinor,
    fmcEliminated: statutoryEliminated,
  })

  const excusedDays = useMemo(() => {
    if (!singleResult) return []
    return singleResult.days.filter(
      (d) => d.status === 'disputed_excused' || d.status === 'unavailable_pre_clock',
    )
  }, [singleResult])

  const handleCopyEmail = async () => {
    const text = buildDDClaimLetterText({
      language,
      mode: workMode,
      input,
      singleResult,
      batchSummary,
      fmcReport,
      templateName: activeTemplateName,
      referenceNo: referenceNo.trim() || undefined,
      carrierName: carrierName.trim() || undefined,
      companyName: letterhead.companyName,
      contactName: letterhead.contactName,
    })
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownloadHtml = () => {
    const htmlLocale: 'zh' | 'en' = isEn ? 'en' : 'zh'
    const safeRef = (referenceNo.trim() || 'DD-Waiver').replace(/[^a-zA-Z0-9_-]+/g, '_')
    let html: string
    if (workMode === 'batch' && batchSummary) {
      html = buildBatchDDHtmlReport({
        summary: batchSummary,
        locale: htmlLocale,
        referenceNo: referenceNo.trim() || undefined,
        carrierName: carrierName.trim() || undefined,
        companyName: letterhead.companyName,
        templateName: activeTemplateName,
        generatedDate: today,
      })
    } else if (singleResult) {
      html = buildSingleDDHtmlReport({
        input,
        result: singleResult,
        fmcReport,
        locale: htmlLocale,
        referenceNo: referenceNo.trim() || undefined,
        carrierName: carrierName.trim() || undefined,
        companyName: letterhead.companyName,
        templateName: activeTemplateName,
        generatedDate: today,
      })
    } else {
      return
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    triggerLocalDownload(blob, `FreightLint-DD-Dossier-${safeRef}-${today}.html`)
  }

  const modalContent = (
    <div
      className="dispute-print-root fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dd-print-title"
    >
      <div className="dispute-print-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Top Modal Header */}
        <div className="no-print flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-950 text-white">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <h2 id="dd-print-title" className="text-sm font-semibold tracking-tight text-zinc-950">
                {locale === 'zh'
                  ? '打印正式 A4《D&D 滞港滞箱费核算与豁免抗辩函》'
                  : 'Printable A4 D&D Waiver & Mitigation Claim Letter'}
              </h2>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
                {locale === 'zh'
                  ? '纯本地生成，含逐日 UTC 核算表与可选 FMC 46 CFR Part 541 法律抗辩条款'
                  : 'Generated 100% locally with UTC day-by-day schedule & optional FMC 46 CFR Part 541 legal defense'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Close"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Options Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-zinc-500">
              {locale === 'zh' ? '语言：' : 'Lang:'}
            </span>
            <div className="inline-flex rounded-md bg-zinc-200/75 p-0.5">
              {(
                [
                  { id: 'zh', label: '中文' },
                  { id: 'en', label: 'English' },
                  { id: 'bilingual', label: locale === 'zh' ? '中英双语' : 'Bilingual' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLanguage(opt.id)}
                  className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition ${
                    language === opt.id
                      ? 'bg-white text-zinc-950 shadow-2xs'
                      : 'text-zinc-600 hover:text-zinc-950'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <span className="text-[11px] font-medium text-zinc-500">
            {workMode === 'batch'
              ? locale === 'zh'
                ? `当前模式：多柜批量抗辩 (${batchSummary?.containerCount ?? 0} 箱)`
                : `Mode: Multi-Container Batch (${batchSummary?.containerCount ?? 0} Cntrs)`
              : locale === 'zh'
                ? `当前模式：单票逐日精算 (${input.containerCount} 箱)`
                : `Mode: Single-Shipment Schedule (${input.containerCount} Cntr)`}
          </span>
        </div>

        {/* Scrollable Body */}
        <div className="dispute-print-body flex-1 space-y-4 overflow-y-auto p-5">
          {/* Letterhead + Counterparty Fields */}
          <div className="no-print grid grid-cols-1 gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-xs sm:grid-cols-2">
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-zinc-600">
                {locale === 'zh' ? '我司抬头：' : 'Company:'}
              </span>
              <input
                type="text"
                value={letterhead.companyName}
                onChange={(e) => updateLetterhead({ companyName: e.target.value })}
                placeholder={locale === 'zh' ? '可选（本机自动记住）' : 'Optional letterhead'}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-zinc-600">
                {locale === 'zh' ? '经办人：' : 'Prepared By:'}
              </span>
              <input
                type="text"
                value={letterhead.contactName}
                onChange={(e) => updateLetterhead({ contactName: e.target.value })}
                placeholder={locale === 'zh' ? '如：物流结算部' : 'e.g. Logistics Ops'}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-zinc-600">
                {locale === 'zh' ? '致船东/码头：' : 'To Carrier:'}
              </span>
              <input
                type="text"
                value={carrierName}
                onChange={(e) => setCarrierName(e.target.value)}
                placeholder={locale === 'zh' ? '如：Maersk / COSCO / 码头结算' : 'Carrier or Terminal Name'}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-zinc-600">
                {locale === 'zh' ? '提单/账单号：' : 'B/L / Inv #:'}
              </span>
              <input
                type="text"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder={locale === 'zh' ? '如：MAEU928374610' : 'e.g. MAEU928374610'}
                className="flex-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 font-mono text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
          </div>

          {/* Printable Formal A4 D&D Waiver & Mitigation Document */}
          <article className="rounded-lg border border-zinc-300 bg-white p-6 text-zinc-900 print:border-0 print:p-0">
            <header className="flex items-start justify-between gap-4 border-b-2 border-zinc-950 pb-4">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                  {letterhead.companyName.trim() ||
                    (isEn ? 'DEMURRAGE & DETENTION AUDIT' : '国际海运滞港滞箱费合规核查')}
                </p>
                <h3 className="mt-1 text-base font-bold tracking-tight text-zinc-950">
                  {isEn
                    ? 'FORMAL DEMURRAGE & DETENTION (D&D) WAIVER & MITIGATION CLAIM'
                    : '滞港滞箱费 (D&D) 逐日核算与减免豁免抗辩函'}
                </h3>
                {isBi && (
                  <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    DEMURRAGE &amp; DETENTION (D&amp;D) · FORMAL WAIVER &amp; MITIGATION REQUEST
                  </p>
                )}
              </div>
              <div className="shrink-0 text-right font-mono text-xs text-zinc-600">
                <p className="font-semibold text-zinc-950">
                  {isEn ? 'Date:' : '日期：'} {today}
                </p>
                {referenceNo.trim() && (
                  <p className="mt-0.5">
                    {isEn ? 'Ref:' : '单号：'} {referenceNo.trim()}
                  </p>
                )}
                {carrierName.trim() && (
                  <p className="mt-0.5 max-w-[260px] truncate" title={carrierName.trim()}>
                    {isEn ? 'To:' : '致：'} {carrierName.trim()}
                  </p>
                )}
              </div>
            </header>

            {/* 3-Column Financial Summary */}
            <section className="mt-4 grid grid-cols-3 divide-x divide-zinc-200 overflow-hidden rounded-md border border-zinc-200 bg-white text-xs">
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {isEn ? 'Invoiced D&D Amount' : '账单实列滞期总额'}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-zinc-950">
                  {formatMoney(invoicedMinor, ccy)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {statutoryEliminated
                    ? isEn
                      ? 'Statutory Waiver (46 CFR § 541.5)'
                      : '法定主张全额豁免 (§ 541.5)'
                    : isEn
                      ? 'Requested Waiver / Credit'
                      : '主张减免 / 核减金额'}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-red-700">
                  −{formatMoney(requestedWaiverMinor, ccy)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {isEn ? 'Net Approved Payable' : '我方核定净应付'}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-zinc-950">
                  {formatMoney(netPayableMinor, ccy)}
                </p>
              </div>
            </section>

            {/* Tariff & Key Milestones Metadata Strip */}
            <section className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-md border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-[11px] sm:grid-cols-4">
              <div>
                <span className="text-zinc-500">{isEn ? 'Calc Mode:' : '计费口径：'}</span>{' '}
                <span className="font-semibold text-zinc-900">
                  {input.mode === 'combined'
                    ? isEn
                      ? 'Combined (D&D)'
                      : '合并计费 (Combined)'
                    : isEn
                      ? 'Separate (Dem + Det)'
                      : '分项计费 (Separate)'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">{isEn ? 'Free-Time Rule:' : '免箱日口径：'}</span>{' '}
                <span className="font-semibold text-zinc-900">
                  {input.freeTimeDayType === 'working'
                    ? isEn
                      ? 'Working Days'
                      : '仅工作日'
                    : isEn
                      ? 'Calendar Days'
                      : '自然日'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">{isEn ? 'Discharge → Gate-Out:' : '卸船 → 提重：'}</span>{' '}
                <span className="num-tabular font-mono font-semibold text-zinc-900">
                  {input.dischargeDate} → {input.gateOutFullDate}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">{isEn ? 'Empty Return:' : '还空箱日：'}</span>{' '}
                <span className="num-tabular font-mono font-semibold text-zinc-900">
                  {input.emptyReturnDate}
                </span>
              </div>
            </section>

            {/* Optional US FMC 46 CFR Part 541 Statutory Defense Section */}
            {fmcReport && fmcReport.findings.length > 0 && (
              <section className="mt-5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
                  {isEn
                    ? 'Statutory Compliance & Legal Defense (US FMC 46 CFR Part 541 / § 545.5)'
                    : isBi
                      ? '美国 FMC 46 CFR Part 541 / § 545.5 法定合规抗辩依据 / STATUTORY DEFENSE'
                      : '美国 FMC 46 CFR Part 541 / § 545.5 法定合规抗辩依据'}
                </h4>
                {fmcReport.paymentObligationEliminated && (
                  <p className="mt-2 rounded border border-red-200 bg-red-50/60 px-3 py-2 text-[11px] font-semibold text-red-800">
                    {isEn
                      ? 'STATUTORY NOTICE: Pursuant to 46 CFR § 541.5, failure to satisfy Part 541 invoicing deadlines (§ 541.7), proper billed-party rules (§ 541.4), or mandatory disclosures (§ 541.6) eliminates the billed party’s statutory obligation to pay the invoiced D&D charges.'
                      : '法定抗辩声明：依据美国海事委员会最终规则 46 CFR § 541.5，因本笔账单违反 Part 541 强制性 30 日开票时限（§ 541.7）、适格受票主体（§ 541.4）或法定必备要件（§ 541.6），受票方依法免除付款义务。'}
                  </p>
                )}
                <table className="mt-2 w-full border-collapse border border-zinc-200 text-left text-[11px]">
                  <thead className="bg-zinc-950 text-white">
                    <tr>
                      <th className="w-40 border border-zinc-800 px-2.5 py-1.5">
                        {isEn ? 'CFR Citation' : '法定条款'}
                      </th>
                      <th className="border border-zinc-800 px-2.5 py-1.5">
                        {isEn ? 'Violation / Mitigation Grounds' : '违规事实与抗辩依据'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {fmcReport.findings.map((f) => (
                      <tr key={f.id} className="align-top odd:bg-white even:bg-zinc-50/50">
                        <td className="border border-zinc-200 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-zinc-900">
                          {f.citation}
                        </td>
                        <td className="border border-zinc-200 px-2.5 py-1.5 leading-relaxed text-zinc-700">
                          <div className="font-semibold text-zinc-950">
                            {isEn ? f.titleEn : isBi ? `${f.titleZh} / ${f.titleEn}` : f.titleZh}
                          </div>
                          <div className="mt-0.5">{isEn ? f.detailEn : f.detailZh}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}

            {/* Schedule Table: Multi-Container Batch OR Single-Container Excusable Days */}
            <section className="mt-5">
              {workMode === 'batch' && batchSummary ? (
                <>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
                    {isEn
                      ? `Multi-Container Audit Schedule (${batchSummary.containerCount} Container(s))`
                      : `多柜逐箱核算明细表（共 ${batchSummary.containerCount} 箱）`}
                  </h4>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full border-collapse border border-zinc-200 text-left text-[11px]">
                      <thead className="bg-zinc-950 text-white">
                        <tr>
                          <th className="w-8 border border-zinc-800 px-2 py-1.5 text-center">#</th>
                          <th className="border border-zinc-800 px-2.5 py-1.5">
                            {isEn ? 'Container #' : '箱号 (ISO 6346)'}
                          </th>
                          <th className="border border-zinc-800 px-2 py-1.5">
                            {isEn ? 'Discharge / Gate-Out / Return' : '卸船 / 提重 / 还空'}
                          </th>
                          <th className="border border-zinc-800 px-2 py-1.5 text-right">
                            {isEn ? `Invoiced (${ccy})` : `账单 (${ccy})`}
                          </th>
                          <th className="border border-zinc-800 px-2 py-1.5 text-right">
                            {isEn ? `Audited (${ccy})` : `核定 (${ccy})`}
                          </th>
                          <th className="border border-zinc-800 px-2 py-1.5 text-right">
                            {isEn ? `Waiver (${ccy})` : `核减 (${ccy})`}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200">
                        {batchSummary.containers.map((c, idx) => {
                          const iso = validateIsoContainerNo(c.row.containerNo)
                          return (
                            <tr key={c.row.id} className="align-top odd:bg-white even:bg-zinc-50/50">
                              <td className="num-tabular border border-zinc-200 px-2 py-1.5 text-center text-zinc-500">
                                {idx + 1}
                              </td>
                              <td className="border border-zinc-200 px-2.5 py-1.5 font-mono font-semibold text-zinc-950">
                                {c.row.containerNo}
                                {!(iso.formatValid && iso.checkDigitValid) && (
                                  <span className="ml-1 font-sans text-[10px] font-medium text-amber-700">
                                    ({isEn ? 'Check-digit' : '校验码异常'})
                                  </span>
                                )}
                                {c.fmcObligationEliminated && (
                                  <div className="mt-0.5 font-sans text-[10px] font-semibold text-red-700">
                                    {isEn
                                      ? `46 CFR § 541.5 Late (+${c.fmcDaysOverdue}d)`
                                      : `46 CFR § 541.5 逾期免付 (+${c.fmcDaysOverdue}天)`}
                                  </div>
                                )}
                              </td>
                              <td className="num-tabular border border-zinc-200 px-2 py-1.5 font-mono text-[10px] text-zinc-600">
                                {c.row.dischargeDate} / {c.row.gateOutFullDate} / {c.row.emptyReturnDate}
                              </td>
                              <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right">
                                {formatMoney(c.billedMinor, ccy)}
                              </td>
                              <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right font-semibold text-zinc-950">
                                {formatMoney(c.auditedMinor, ccy)}
                              </td>
                              <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right font-semibold text-red-700">
                                {c.recoverableMinor > 0
                                  ? `−${formatMoney(c.recoverableMinor, ccy)}`
                                  : '0.00'}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
                    {isEn
                      ? `Excusable / Non-Clock Days Evidence Schedule (${excusedDays.length} Day(s))`
                      : `免责抗辩日与码头未放行证据明细（共 ${excusedDays.length} 天）`}
                  </h4>
                  {excusedDays.length === 0 ? (
                    <p className="mt-2 rounded border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] text-zinc-600">
                      {isEn
                        ? 'No individual excusable dispute days marked; reconciliation is based strictly on tariff free-time, weekend/holiday exclusions, and tier rates.'
                        : '当前未额外标记单日抗辩事由，本次核减严格依据免箱期、节假日顺延与阶梯费率逐日精算及法定合规规则生成。'}
                    </p>
                  ) : (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full border-collapse border border-zinc-200 text-left text-[11px]">
                        <thead className="bg-zinc-950 text-white">
                          <tr>
                            <th className="w-8 border border-zinc-800 px-2 py-1.5 text-center">#</th>
                            <th className="w-28 border border-zinc-800 px-2.5 py-1.5">
                              {isEn ? 'UTC Date' : '日期 (UTC)'}
                            </th>
                            <th className="w-24 border border-zinc-800 px-2 py-1.5">
                              {isEn ? 'Phase' : '阶段'}
                            </th>
                            <th className="border border-zinc-800 px-2.5 py-1.5">
                              {isEn ? 'Excusable Reason & Evidence Note' : '免责抗辩事由与举证备注'}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200">
                          {excusedDays.map((d, idx) => {
                            const reasonMeta = d.disputeReason
                              ? getDisputeReasonMeta(d.disputeReason)
                              : null
                            const reasonLabel =
                              d.status === 'unavailable_pre_clock'
                                ? isEn
                                  ? 'Container Unavailable at Terminal (Pre-Clock)'
                                  : '码头尚未开放提柜（不计入免箱/滞期）'
                                : reasonMeta
                                  ? isEn
                                    ? reasonMeta.labelEn
                                    : isBi
                                      ? `${reasonMeta.labelZh} / ${reasonMeta.labelEn}`
                                      : reasonMeta.labelZh
                                  : isEn
                                    ? 'Non-Fault Excusable Day'
                                    : '不可归责抗辩日'
                            return (
                              <tr key={`${d.phase}-${d.date}`} className="align-top odd:bg-white even:bg-zinc-50/50">
                                <td className="num-tabular border border-zinc-200 px-2 py-1.5 text-center text-zinc-500">
                                  {idx + 1}
                                </td>
                                <td className="num-tabular border border-zinc-200 px-2.5 py-1.5 font-mono font-semibold text-zinc-950">
                                  {d.date}
                                </td>
                                <td className="border border-zinc-200 px-2 py-1.5 uppercase text-zinc-600">
                                  {d.phase}
                                </td>
                                <td className="border border-zinc-200 px-2.5 py-1.5 text-zinc-700">
                                  <span className="font-medium text-zinc-950">{reasonLabel}</span>
                                  {d.disputeNote && (
                                    <span className="ml-1.5 text-zinc-500">— {d.disputeNote}</span>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Dual Signature Block */}
            <footer className="mt-6 grid grid-cols-2 gap-6 border-t border-zinc-200 pt-4 text-xs">
              <div className="space-y-6">
                <p className="font-semibold text-zinc-900">
                  {isEn ? 'Shipper / Consignee Claim Submission' : '货方 / 收货人抗辩申诉签章'}
                </p>
                <div className="border-b border-dashed border-zinc-400 pt-4" />
                <p className="text-[10px] text-zinc-500">
                  {letterhead.contactName.trim()
                    ? `${isEn ? 'Prepared by' : '经办人'}：${letterhead.contactName.trim()}`
                    : isEn
                      ? 'Authorized Signature & Date'
                      : '经办/审核签字与日期'}
                </p>
              </div>
              <div className="space-y-6">
                <p className="font-semibold text-zinc-900">
                  {isEn ? 'Carrier / Terminal Waiver Confirmation' : '船东 / 码头减免豁免确认签章'}
                </p>
                <div className="border-b border-dashed border-zinc-400 pt-4" />
                <p className="text-[10px] text-zinc-500">
                  {isEn
                    ? 'Waiver Case # / Credit Note Ref & Stamp'
                    : '豁免批复号 / Credit Note 编号及公章'}
                </p>
              </div>
            </footer>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 text-[10px] text-zinc-400">
              <span>
                {isEn
                  ? 'Generated 100% locally by FreightLint (Pure UTC Calendar & FMC 46 CFR Part 541 Engine).'
                  : '本抗辩函由 FreightLint 纯本地 UTC 日历与 FMC 46 CFR Part 541 合规引擎生成（数据不出本机）。'}
              </span>
              <span className="font-mono text-zinc-500" title={`SHA-256: ${evidenceStamp.sha256}`}>
                SHA-256: {evidenceStamp.shortCode}
              </span>
            </div>
          </article>
        </div>

        {/* Footer Actions */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void handleCopyEmail()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5 text-zinc-400" />}
            {copied
              ? locale === 'zh'
                ? '已复制抗辩邮件正文'
                : 'Copied Claim Email'
              : locale === 'zh'
                ? '复制抗辩邮件正文'
                : 'Copy Waiver Email'}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950"
            >
              <Download className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh' ? '导出离线 HTML' : 'Export Offline HTML'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
            >
              {locale === 'zh' ? '关闭' : 'Close'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Printer className="h-3.5 w-3.5" />
              {locale === 'zh' ? '打印 / 另存 A4 PDF' : 'Print / Save A4 PDF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent
}
