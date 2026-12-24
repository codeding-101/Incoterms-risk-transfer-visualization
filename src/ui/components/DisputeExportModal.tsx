import { useMemo, useState } from 'react'
import { Check, Copy, FileSpreadsheet, FileText, Printer, ShieldCheck, X } from 'lucide-react'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import {
  buildDisputeText,
  buildDisputeXlsxBuffer,
  type ExportLanguage,
} from '@/exporters/disputeSheet'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { formatMoney } from '@/domain/primitives/money'
import type { Locale } from '../i18n'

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
  const [includeDD, setIncludeDD] = useState<boolean>(defaultIncludeDD && Boolean(ddResult))
  const [copied, setCopied] = useState(false)
  const [exportingXlsx, setExportingXlsx] = useState(false)

  const disputeText = useMemo(
    () =>
      buildDisputeText({
        shipment,
        billItems,
        report,
        ddInput,
        ddResult: ddResult ?? undefined,
        includeDD,
        language: exportLang,
      }),
    [shipment, billItems, report, ddInput, ddResult, includeDD, exportLang],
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
        report,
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
            <span className="text-xs font-semibold text-slate-600">
              {locale === 'zh' ? '核减单语言：' : 'Output Language:'}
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
          {/* Executive Summary Banner */}
          <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div>
              <span className="text-slate-500">
                {exportLang === 'en' ? 'Total Invoiced' : '账单实列总额'}
              </span>
              <p className="num-tabular mt-0.5 text-base font-bold text-slate-900">
                {formatMoney(report.totalBilledMinor, ccy)}
              </p>
            </div>
            <div>
              <span className="font-semibold text-rose-700">
                {exportLang === 'en' ? 'Disputable Savings' : '确定性可核减金额'}
              </span>
              <p className="num-tabular mt-0.5 text-base font-bold text-rose-700">
                {formatMoney(report.totalHardDisputedMinor, ccy)}
              </p>
            </div>
            <div>
              <span className="font-semibold text-teal-800">
                {exportLang === 'en' ? 'Audited Payable' : '核定建议应付'}
              </span>
              <p className="num-tabular mt-0.5 text-base font-bold text-teal-900">
                {formatMoney(report.auditedPayableMinor, ccy)}
              </p>
            </div>
          </div>

          <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-4 font-mono text-xs leading-relaxed text-slate-800">
            {disputeText}
          </pre>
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
