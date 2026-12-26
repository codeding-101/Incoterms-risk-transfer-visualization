import { useMemo, useState } from 'react'
import {
  Check,
  CheckSquare,
  Copy,
  FileSpreadsheet,
  FileText,
  Printer,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { filterAuditReportByFindingIds } from '@/domain/audit/landedCost'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import {
  buildDisputeText,
  buildDisputeXlsxBuffer,
  type ExportLanguage,
} from '@/exporters/disputeSheet'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { formatMoney } from '@/domain/primitives/money'
import { FormalClaimLetterView } from './FormalClaimLetterView'
import { CATEGORY_LABELS, type Locale } from '../i18n'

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

interface DisputeExportModalProps {
  locale: Locale
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  ddInput?: DDCalculationInput
  ddResult?: DDCalculationResult | null
  defaultIncludeDD: boolean
  onClose: () => void
}

export function DisputeExportModal({
  locale,
  shipment,
  billItems,
  report,
  ddInput,
  ddResult,
  defaultIncludeDD,
  onClose,
}: DisputeExportModalProps) {
  const [exportLang, setExportLang] = useState<ExportLanguage>(locale === 'en' ? 'en' : 'zh')
  const [previewMode, setPreviewMode] = useState<'letter' | 'text'>('letter')
  const [letterhead, setLetterhead] = useState<{ companyName: string; contactName: string }>(() =>
    loadLetterhead(),
  )
  const [includeDD, setIncludeDD] = useState<boolean>(defaultIncludeDD && Boolean(ddResult))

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
  const [copied, setCopied] = useState(false)
  const [exportingXlsx, setExportingXlsx] = useState(false)
  const [selectorOpen, setSelectorOpen] = useState(true)
  const [selectedFindingIds, setSelectedFindingIds] = useState<Set<string>>(() => {
    const hardIds = report.findings.filter((f) => !f.isAdvisory).map((f) => f.id)
    return new Set(hardIds.length > 0 ? hardIds : report.findings.map((f) => f.id))
  })

  const filteredReport = useMemo(
    () => filterAuditReportByFindingIds(report, selectedFindingIds),
    [report, selectedFindingIds],
  )

  const toggleFinding = (id: string) => {
    setSelectedFindingIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const disputeText = useMemo(
    () =>
      buildDisputeText({
        shipment,
        billItems,
        report: filteredReport,
        ddInput,
        ddResult: ddResult ?? undefined,
        includeDD,
        language: exportLang,
      }),
    [shipment, billItems, filteredReport, ddInput, ddResult, includeDD, exportLang],
  )

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(disputeText)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback textarea selection copy
      const ta = document.createElement('textarea')
      ta.value = disputeText
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleDownloadXlsx = async () => {
    setExportingXlsx(true)
    try {
      const buf = await buildDisputeXlsxBuffer({
        shipment,
        billItems,
        report: filteredReport,
        ddInput,
        ddResult: ddResult ?? undefined,
        includeDD,
        language: exportLang,
      })
      const blob = new Blob([buf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      const safeRef = (shipment.shipmentRef || 'dispute').replace(/[^a-zA-Z0-9_-]+/g, '-')
      triggerLocalDownload(blob, `FreightLint-Dispute-${safeRef}.xlsx`)
    } finally {
      setExportingXlsx(false)
    }
  }

  const handlePrintPdf = () => {
    window.print()
  }

  const ccy = report.settlementCurrency

  return (
    <div
      className="dispute-print-root fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispute-export-title"
    >
      <div className="dispute-print-card flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header (hidden on print) */}
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-teal-600" />
            <div>
              <h2 id="dispute-export-title" className="text-base font-bold text-slate-900">
                {locale === 'zh'
                  ? '生成《物流费用核减异议单》(Dispute Sheet)'
                  : 'Export Freight Audit & Dispute Sheet'}
              </h2>
              <p className="mt-0.5 flex items-center gap-1 text-[11px] text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                {locale === 'zh'
                  ? '纯本地生成微信/邮件交涉文本、A4 打印 PDF 与带公式样式的审定 Excel'
                  : 'Generated 100% locally as copyable email/chat text, printable A4 PDF, or styled .xlsx workbook'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Options Bar (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5">
              {(
                [
                  { id: 'letter', zh: '正式 A4 核减函', en: 'Formal A4 Letter' },
                  { id: 'text', zh: '微信 / 邮件纯文本', en: 'Chat / Email Text' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setPreviewMode(mode.id)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    previewMode === mode.id
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {locale === 'zh' ? mode.zh : mode.en}
                </button>
              ))}
            </div>

            <span className="text-xs font-semibold text-slate-600">
              {locale === 'zh' ? '语言：' : 'Lang:'}
            </span>
            <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5">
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
                  onClick={() => setExportLang(opt.id)}
                  className={`cursor-pointer rounded-md px-3 py-1 text-xs font-semibold transition ${
                    exportLang === opt.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {ddResult && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includeDD}
                onChange={(e) => setIncludeDD(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600"
              />
              <span>
                {locale === 'zh'
                  ? `附带 D&D 滞期核查明细 (${formatMoney(Math.max(0, ddResult.overchargeVsBilledMinor ?? ddResult.disputeSavingsMinor), ddResult.currency)})`
                  : `Include D&D Verification (${formatMoney(Math.max(0, ddResult.overchargeVsBilledMinor ?? ddResult.disputeSavingsMinor), ddResult.currency)})`}
              </span>
            </label>
          )}
        </div>

        {/* Printable Document Preview */}
        <div className="dispute-print-body flex-1 space-y-4 overflow-y-auto p-5">
          {/* Interactive Selective Dispute Finding Picker (hidden on print) */}
          {report.findings.length > 0 && (
            <div className="no-print rounded-xl border border-slate-200 bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setSelectorOpen((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-800"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600" />
                  {locale === 'zh'
                    ? `勾选纳入本次核减单的异常项（已选 ${selectedFindingIds.size} / ${report.findings.length} 项）`
                    : `Select Findings to Include (${selectedFindingIds.size} / ${report.findings.length})`}
                </button>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFindingIds(
                        new Set(report.findings.filter((f) => !f.isAdvisory).map((f) => f.id)),
                      )
                    }
                    className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {locale === 'zh' ? '仅选硬性异常' : 'Hard Only'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFindingIds(new Set(report.findings.map((f) => f.id)))}
                    className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {locale === 'zh' ? '全选' : 'All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFindingIds(new Set())}
                    className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-500 hover:bg-slate-100"
                  >
                    {locale === 'zh' ? '清空' : 'None'}
                  </button>
                </div>
              </div>

              {selectorOpen && (
                <div className="max-h-36 divide-y divide-slate-100 overflow-y-auto border-t border-slate-200 bg-white px-3.5 py-1">
                  {report.findings.map((f) => {
                    const checked = selectedFindingIds.has(f.id)
                    return (
                      <label
                        key={f.id}
                        className="flex cursor-pointer items-center justify-between gap-2 py-1.5 text-xs hover:bg-slate-50"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFinding(f.id)}
                            className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-teal-600"
                          />
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              f.severity === 'error'
                                ? 'bg-rose-100 text-rose-800'
                                : f.severity === 'warning'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {CATEGORY_LABELS[locale][f.category]}
                          </span>
                          <span className="truncate font-medium text-slate-800">
                            {locale === 'zh' ? f.titleZh : f.titleEn}
                          </span>
                        </div>
                        <span className="num-tabular shrink-0 font-mono text-[11px] font-bold text-slate-600">
                          {f.disputedAmountMinor > 0
                            ? `${f.isAdvisory ? '~' : '-'}${formatMoney(f.disputedAmountMinor, ccy)}`
                            : '—'}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Optional Local Letterhead Inputs for Formal A4 Claim Letter (hidden on print) */}
          {previewMode === 'letter' && (
            <div className="no-print grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs sm:grid-cols-2">
              <label className="flex items-center gap-2">
                <span className="shrink-0 font-semibold text-slate-600">
                  {locale === 'zh' ? '我司抬头：' : 'Company:'}
                </span>
                <input
                  type="text"
                  value={letterhead.companyName}
                  onChange={(e) => updateLetterhead({ companyName: e.target.value })}
                  placeholder={
                    locale === 'zh'
                      ? '可选（本机自动记住，如：XX 进出口有限公司）'
                      : 'Optional letterhead (saved locally)'
                  }
                  className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="shrink-0 font-semibold text-slate-600">
                  {locale === 'zh' ? '经办人：' : 'Prepared By:'}
                </span>
                <input
                  type="text"
                  value={letterhead.contactName}
                  onChange={(e) => updateLetterhead({ contactName: e.target.value })}
                  placeholder={
                    locale === 'zh' ? '如：财务部 / 物流主管' : 'e.g. Finance / Logistics Ops'
                  }
                  className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                />
              </label>
            </div>
          )}

          {previewMode === 'letter' ? (
            <FormalClaimLetterView
              shipment={shipment}
              billItems={billItems}
              report={filteredReport}
              ddResult={ddResult}
              includeDD={includeDD}
              language={exportLang}
              companyName={letterhead.companyName}
              contactName={letterhead.contactName}
            />
          ) : (
            <>
              {/* Executive Summary Banner */}
              <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                <div>
                  <span className="text-slate-500">
                    {exportLang === 'en' ? 'Total Invoiced' : '账单实列总额'}
                  </span>
                  <p className="num-tabular mt-0.5 text-base font-bold text-slate-900">
                    {formatMoney(filteredReport.totalBilledMinor, ccy)}
                  </p>
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                    <CheckSquare className="h-3.5 w-3.5" />
                    {exportLang === 'en' ? 'Selected Disputable' : '本次主张核减金额'}
                  </span>
                  <p className="num-tabular mt-0.5 text-base font-bold text-rose-700">
                    {formatMoney(filteredReport.totalHardDisputedMinor, ccy)}
                  </p>
                </div>
                <div>
                  <span className="font-semibold text-teal-800">
                    {exportLang === 'en' ? 'Audited Payable' : '核定建议应付'}
                  </span>
                  <p className="num-tabular mt-0.5 text-base font-bold text-teal-900">
                    {formatMoney(filteredReport.auditedPayableMinor, ccy)}
                  </p>
                </div>
              </div>

              <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-800">
                {disputeText}
              </pre>
            </>
          )}
        </div>

        {/* Action Footer (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                {locale === 'zh' ? '已复制到剪贴板' : 'Copied to Clipboard'}
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" />
                {locale === 'zh' ? '复制微信 / 邮件话术' : 'Copy Text for Email / Chat'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Printer className="h-3.5 w-3.5 text-slate-500" />
            {locale === 'zh' ? '打印 / 另存 A4 PDF' : 'Print / Save A4 PDF'}
          </button>

          <button
            type="button"
            disabled={exportingXlsx}
            onClick={() => void handleDownloadXlsx()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {exportingXlsx
              ? locale === 'zh'
                ? '正在生成...'
                : 'Exporting...'
              : locale === 'zh'
                ? '导出审定 Excel (.xlsx)'
                : 'Export Audited Excel (.xlsx)'}
          </button>
        </div>
      </div>
    </div>
  )
}
