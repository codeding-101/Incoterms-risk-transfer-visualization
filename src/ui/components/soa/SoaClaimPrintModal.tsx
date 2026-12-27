import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText, Printer, ShieldCheck, X } from 'lucide-react'
import type { BatchSoaAuditReport } from '@/domain/audit/batchAudit'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'
import type { ExportLanguage } from '@/exporters/disputeSheet'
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

interface SoaClaimPrintModalProps {
  locale: Locale
  forwarderName: string
  batchReport: BatchSoaAuditReport
  onClose: () => void
}

export function SoaClaimPrintModal({
  locale,
  forwarderName,
  batchReport,
  onClose,
}: SoaClaimPrintModalProps) {
  const [language, setLanguage] = useState<ExportLanguage>(locale === 'en' ? 'en' : 'zh')
  const [letterhead, setLetterhead] = useState<{ companyName: string; contactName: string }>(() =>
    loadLetterhead(),
  )
  const [onlyFlaggedBls, setOnlyFlaggedBls] = useState(true)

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
        // ignore storage quota errors
      }
      return next
    })
  }

  const isEn = language === 'en'
  const isBi = language === 'bilingual'
  const ccy = batchReport.settlementCurrency
  const today = new Date().toISOString().slice(0, 10)
  const visibleShipments = onlyFlaggedBls
    ? batchReport.shipments.filter((s) => s.hasIssues)
    : batchReport.shipments
  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'monthly_soa_claim',
    forwarderName,
    settlementCurrency: ccy,
    totalShipments: batchReport.totalShipments,
    totalBilledMinor: batchReport.totalBilledMinor,
    totalHardDisputedMinor: batchReport.totalHardDisputedMinor,
    auditedPayableMinor: batchReport.auditedPayableMinor,
    shipments: visibleShipments.map((s) => ({
      blNo: s.blNo,
      billed: s.report.totalBilledMinor,
      disputed: s.report.totalHardDisputedMinor,
    })),
  })

  const modalContent = (
    <div
      className="dispute-print-root fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soa-print-title"
    >
      <div className="dispute-print-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="no-print flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-950 text-white">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <h2 id="soa-print-title" className="text-sm font-semibold tracking-tight text-zinc-950">
                {locale === 'zh'
                  ? '打印正式 A4《月结对账单 (SOA) 核减确认函》'
                  : 'Printable A4 Monthly SOA Dispute & Credit Note Letter'}
              </h2>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
                {locale === 'zh'
                  ? '纯本地排版生成，可直接通过浏览器打印或另存为正式 A4 PDF'
                  : 'Formatted 100% locally for clean A4 printing or Save as PDF'}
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

          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
            <input
              type="checkbox"
              checked={onlyFlaggedBls}
              onChange={(e) => setOnlyFlaggedBls(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
            />
            <span>
              {locale === 'zh'
                ? `仅列出异常提单 (${batchReport.flaggedShipments}/${batchReport.totalShipments})`
                : `Flagged B/Ls only (${batchReport.flaggedShipments}/${batchReport.totalShipments})`}
            </span>
          </label>
        </div>

        {/* Body */}
        <div className="dispute-print-body flex-1 space-y-4 overflow-y-auto p-5">
          <div className="no-print grid grid-cols-1 gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-xs sm:grid-cols-2">
            <label className="flex items-center gap-2">
              <span className="shrink-0 font-medium text-zinc-600">
                {locale === 'zh' ? '我司抬头：' : 'Company:'}
              </span>
              <input
                type="text"
                value={letterhead.companyName}
                onChange={(e) => updateLetterhead({ companyName: e.target.value })}
                placeholder={
                  locale === 'zh' ? '可选（本机自动记住）' : 'Optional letterhead (saved locally)'
                }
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
                placeholder={
                  locale === 'zh' ? '如：财务结算部' : 'e.g. Finance / Logistics Ops'
                }
                className="flex-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
          </div>

          {/* Printable Formal A4 Monthly SOA Reconciliation Document */}
          <article className="rounded-lg border border-zinc-300 bg-white p-6 text-zinc-900 print:border-0 print:p-0">
            <header className="flex items-start justify-between gap-4 border-b-2 border-zinc-950 pb-4">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
                  {letterhead.companyName.trim() ||
                    (isEn ? 'MONTHLY FREIGHT SETTLEMENT AUDIT' : '国际物流月结对账与财务结算')}
                </p>
                <h3 className="mt-1 text-base font-bold tracking-tight text-zinc-950">
                  {isEn
                    ? 'MONTHLY STATEMENT OF ACCOUNT (SOA) AUDIT & CREDIT NOTE SUMMARY'
                    : '月结对账单 (SOA) 核减异议汇总确认函'}
                </h3>
                {isBi && (
                  <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    MONTHLY STATEMENT OF ACCOUNT (SOA) · CREDIT NOTE SUMMARY
                  </p>
                )}
              </div>
              <div className="shrink-0 text-right font-mono text-xs text-zinc-600">
                <p className="font-semibold text-zinc-950">
                  {isEn ? 'Date:' : '日期：'} {today}
                </p>
                <p className="mt-0.5 max-w-[260px] truncate" title={forwarderName}>
                  {isEn ? 'Counterparty:' : '对账方：'} {forwarderName}
                </p>
              </div>
            </header>

            <section className="mt-4 grid grid-cols-3 divide-x divide-zinc-200 overflow-hidden rounded-md border border-zinc-200 bg-white text-xs">
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {isEn
                    ? `SOA Invoiced (${batchReport.totalShipments} B/Ls)`
                    : `月结实列总额 (${batchReport.totalShipments} 票)`}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-zinc-950">
                  {formatMoney(batchReport.totalBilledMinor, ccy)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {isEn ? 'Total Requested Credit' : '月结主张核减总额'}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-red-700">
                  −{formatMoney(batchReport.totalHardDisputedMinor, ccy)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-500">
                  {isEn ? 'Net Approved SOA Payable' : '月结核定净应付'}
                </p>
                <p className="num-tabular mt-1 text-base font-bold text-zinc-950">
                  {formatMoney(batchReport.auditedPayableMinor, ccy)}
                </p>
              </div>
            </section>

            <section className="mt-5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-900">
                {isEn
                  ? `Per-Shipment Reconciliation Schedule (${visibleShipments.length} B/L(s))`
                  : `逐票核减明细清单（共 ${visibleShipments.length} 票）`}
              </h4>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-collapse border border-zinc-200 text-left text-[11px]">
                  <thead className="bg-zinc-950 text-white">
                    <tr>
                      <th className="w-8 border border-zinc-800 px-2 py-1.5 text-center">#</th>
                      <th className="border border-zinc-800 px-2.5 py-1.5">
                        {isEn ? 'B/L / Ref No.' : '提单 / 业务单号'}
                      </th>
                      <th className="border border-zinc-800 px-2 py-1.5 text-right">
                        {isEn ? `Invoiced (${ccy})` : `实收 (${ccy})`}
                      </th>
                      <th className="border border-zinc-800 px-2 py-1.5 text-right">
                        {isEn ? `Credit (${ccy})` : `核减 (${ccy})`}
                      </th>
                      <th className="border border-zinc-800 px-2 py-1.5 text-right">
                        {isEn ? `Approved (${ccy})` : `核定应付 (${ccy})`}
                      </th>
                      <th className="border border-zinc-800 px-2.5 py-1.5">
                        {isEn ? 'Audit Findings Summary' : '核查异议摘要'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {visibleShipments.map((s, idx) => (
                      <tr key={s.blNo} className="align-top odd:bg-white even:bg-zinc-50/50">
                        <td className="num-tabular border border-zinc-200 px-2 py-1.5 text-center text-zinc-500">
                          {idx + 1}
                        </td>
                        <td className="border border-zinc-200 px-2.5 py-1.5">
                          <div className="font-mono font-semibold text-zinc-950">{s.blNo}</div>
                          <div className="text-[10px] text-zinc-500">
                            {s.shipment.incoterm} · {s.shipment.transportMode}
                            {s.matchedRateCardName ? ` · ${s.matchedRateCardName}` : ''}
                          </div>
                        </td>
                        <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right">
                          {formatMoney(s.report.totalBilledMinor, ccy)}
                        </td>
                        <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right font-semibold text-red-700">
                          {s.report.totalHardDisputedMinor > 0
                            ? `−${formatMoney(s.report.totalHardDisputedMinor, ccy)}`
                            : '0.00'}
                        </td>
                        <td className="num-tabular whitespace-nowrap border border-zinc-200 px-2 py-1.5 text-right font-semibold text-zinc-950">
                          {formatMoney(s.report.auditedPayableMinor, ccy)}
                        </td>
                        <td className="border border-zinc-200 px-2.5 py-1.5 leading-relaxed text-zinc-700">
                          {s.report.findings.length === 0 ? (
                            <span className="text-zinc-400">
                              {isEn ? 'No issues' : '核对相符'}
                            </span>
                          ) : (
                            s.report.findings.map((f) => (
                              <div key={f.id} className="mb-1 last:mb-0">
                                <span className="font-mono text-[10px] font-semibold text-zinc-500">
                                  [{f.ruleId}]
                                </span>{' '}
                                <span className="font-medium text-zinc-900">
                                  {isEn ? f.titleEn : isBi ? `${f.titleZh} / ${f.titleEn}` : f.titleZh}
                                </span>
                                {f.disputedAmountMinor > 0 && (
                                  <span className="num-tabular ml-1 font-mono text-[10px] text-red-700">
                                    (−{formatMoney(f.disputedAmountMinor, ccy)})
                                  </span>
                                )}
                              </div>
                            ))
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <footer className="mt-6 grid grid-cols-2 gap-6 border-t border-zinc-200 pt-4 text-xs">
              <div className="space-y-6">
                <p className="font-semibold text-zinc-900">
                  {isEn ? 'Shipper / Importer Finance Approval' : '我方财务 / 物流复核签章'}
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
                  {isEn ? 'Forwarder Monthly SOA Credit Confirmation' : '对账方月结核减确认签章'}
                </p>
                <div className="border-b border-dashed border-zinc-400 pt-4" />
                <p className="text-[10px] text-zinc-500">
                  {isEn ? 'Revised SOA / Credit Note Ref & Stamp' : '更正对账单号 / Credit Note 编号及公章'}
                </p>
              </div>
            </footer>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 text-[10px] text-zinc-400">
              <span>
                {isEn
                  ? 'Generated 100% locally by FreightLint (Zero-Server Deterministic SOA Engine).'
                  : '本确认函由 FreightLint 纯本地确定性月结引擎生成（数据不出本机）。'}
              </span>
              <span className="font-mono text-zinc-500" title={`SHA-256: ${evidenceStamp.sha256}`}>
                SHA-256: {evidenceStamp.shortCode}
              </span>
            </div>
          </article>
        </div>

        {/* Footer */}
        <div className="no-print flex items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3.5">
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
  )

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent
}
