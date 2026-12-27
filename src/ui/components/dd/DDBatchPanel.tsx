import { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  calculateDDBatch,
  type DDContainerRowInput,
} from '@/domain/dd/ddBatchCalculator'
import type {
  DDCalculationInput,
  DisputedDayEntry,
  DisputeReasonCode,
} from '@/domain/dd/ddCalculator'
import { validateIsoContainerNo } from '@/domain/primitives/isoContainer'
import { formatMoney } from '@/domain/primitives/money'
import { parseDDBatchFile, parseDDBatchText } from '@/importers/ddBatchParser'
import {
  buildDDBatchDisputeText,
  buildDDBatchDisputeWorkbook,
} from '@/exporters/ddBatchExport'
import { downloadSampleDDBatchXlsx, triggerLocalDownload } from '@/importers/sampleFiles'
import { DD_BATCH_PASTE_SAMPLE } from '@/demos/ddBatchDemo'
import { DDTimelineGrid } from './DDTimelineGrid'
import type { Locale } from '../../i18n'

interface DDBatchPanelProps {
  locale: Locale
  baseInput: DDCalculationInput
  activeTemplateName?: string
  rows: DDContainerRowInput[]
  selectedRowId: string | null
  onChangeRows: (rows: DDContainerRowInput[]) => void
  onSelectRow: (id: string | null) => void
  onLoadDemo: () => void
}

export function DDBatchPanel({
  locale,
  baseInput,
  activeTemplateName,
  rows,
  selectedRowId,
  onChangeRows,
  onSelectRow,
  onLoadDemo,
}: DDBatchPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [exporting, setExporting] = useState(false)

  const summary = useMemo(
    () => calculateDDBatch(baseInput, rows),
    [baseInput, rows],
  )

  const activeContainer = useMemo(() => {
    if (selectedRowId) {
      return summary.containers.find((c) => c.row.id === selectedRowId) ?? summary.containers[0] ?? null
    }
    return summary.containers[0] ?? null
  }, [summary.containers, selectedRowId])

  const ccy = summary.currency
  const overchargePct =
    summary.totalBilledMinor > 0
      ? ((summary.totalRecoverableMinor / summary.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null)
    try {
      const parsed = await parseDDBatchFile(file)
      if (parsed.length === 0) {
        setErrorMsg(
          locale === 'zh'
            ? '未从文件中识别到包含有效日期（卸船/提重/还空）的集装箱行，请检查表头或改用“粘贴多柜明细”。'
            : 'No valid container rows with Discharge/Gate-Out/Empty-Return dates found in file.',
        )
        return
      }
      onChangeRows(parsed)
      onSelectRow(parsed[0]?.id ?? null)
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : locale === 'zh'
            ? '文件解析失败'
            : 'Failed to parse file',
      )
    }
  }

  const handleApplyPaste = (mode: 'replace' | 'append') => {
    setErrorMsg(null)
    const parsed = parseDDBatchText(pasteText)
    if (parsed.length === 0) {
      setErrorMsg(
        locale === 'zh'
          ? '未能解析出有效多柜行，请确认每行至少包含 3 个日期（卸船、提重、还空）和金额。'
          : 'Could not parse container rows. Ensure each row has at least 3 dates (Discharge, Gate-Out, Empty Return).',
      )
      return
    }
    const next = mode === 'replace' ? parsed : [...rows, ...parsed]
    onChangeRows(next)
    onSelectRow(parsed[0]?.id ?? null)
    setPasteOpen(false)
    setPasteText('')
  }

  const handleUpdateRow = (id: string, patch: Partial<DDContainerRowInput>) => {
    onChangeRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const handleAddRow = () => {
    const nextId = `ddb-${Date.now()}`
    const newRow: DDContainerRowInput = {
      id: nextId,
      containerNo: `CNTR${String(rows.length + 1).padStart(7, '0')}`,
      dischargeDate: baseInput.dischargeDate,
      gateOutFullDate: baseInput.gateOutFullDate,
      emptyReturnDate: baseInput.emptyReturnDate,
      billedAmount: 0,
      disputedDays: [],
    }
    onChangeRows([...rows, newRow])
    onSelectRow(nextId)
  }

  const handleDeleteRow = (id: string) => {
    const next = rows.filter((r) => r.id !== id)
    onChangeRows(next)
    if (selectedRowId === id) {
      onSelectRow(next[0]?.id ?? null)
    }
  }

  const handleToggleDisputedDay = (rowId: string, date: string, reason: DisputeReasonCode) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target) return
    const cur = target.disputedDays ?? []
    const exists = cur.some((d) => d.date === date)
    const nextDisputes = exists
      ? cur.filter((d) => d.date !== date)
      : [...cur, { date, reason }]
    handleUpdateRow(rowId, { disputedDays: nextDisputes })
  }

  const handleUpdateDisputedDay = (
    rowId: string,
    date: string,
    patch: Partial<DisputedDayEntry>,
  ) => {
    const target = rows.find((r) => r.id === rowId)
    if (!target) return
    const nextDisputes = (target.disputedDays ?? []).map((d) =>
      d.date === date ? { ...d, ...patch } : d,
    )
    handleUpdateRow(rowId, { disputedDays: nextDisputes })
  }

  const handleCopyDisputeText = async () => {
    const text = buildDDBatchDisputeText(
      summary,
      {
        templateName: activeTemplateName,
        blNo: rows.find((r) => r.blNo)?.blNo,
      },
      'bilingual',
    )
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // ignore
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const handleExportXlsx = async () => {
    setExporting(true)
    try {
      const blob = await buildDDBatchDisputeWorkbook(summary, {
        templateName: activeTemplateName,
      })
      triggerLocalDownload(blob, `FreightLint-DD-Batch-Audit-${new Date().toISOString().slice(0, 10)}.xlsx`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Unified Batch Financial Summary Bar */}
      <section className="grid grid-cols-1 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '批量核对箱数 / 存在多收' : 'Containers Audited / Overbilled'}
          </p>
          <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
            {summary.containerCount}
            <span className="ml-2 text-xs font-semibold text-red-700">
              / {summary.overbilledContainerCount} {locale === 'zh' ? '柜异常' : 'overbilled'}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {locale === 'zh'
              ? `总计费天数：滞港 ${summary.totalBillableDemurrageDays} 天 · 滞箱 ${summary.totalBillableDetentionDays} 天`
              : `Total billable: ${summary.totalBillableDemurrageDays}d Dem · ${summary.totalBillableDetentionDays}d Det`}
          </p>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '船东多柜账单实收合计' : 'Carrier Total Invoiced'}
          </p>
          <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
            {formatMoney(summary.totalBilledMinor, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {locale === 'zh'
              ? `按当前费率模板规则复算：${formatMoney(summary.totalStrictMinor, ccy)}`
              : `Strict carrier tariff total: ${formatMoney(summary.totalStrictMinor, ccy)}`}
          </p>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '核定应付总额（剔除抗辩日）' : 'Audited Payable Total'}
          </p>
          <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
            {formatMoney(summary.totalAuditedMinor, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {locale === 'zh'
              ? '已应用 FMC 未放行、节假日顺延与逐箱抗辩豁免'
              : 'Includes FMC pre-availability, holiday & disputed-day waivers'}
          </p>
        </div>

        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-zinc-500">
              {locale === 'zh' ? '多柜合计可追回 / 核减金额' : 'Total Recoverable Reduction'}
            </p>
            {summary.totalRecoverableMinor > 0 && (
              <span className="num-tabular rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                −{overchargePct}%
              </span>
            )}
          </div>
          <p
            className={`num-tabular mt-1.5 text-[22px] font-semibold tracking-tight ${
              summary.totalRecoverableMinor > 0 ? 'text-red-700' : 'text-zinc-950'
            }`}
          >
            {formatMoney(summary.totalRecoverableMinor, ccy)}
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            {summary.fmcLateContainerCount > 0 ? (
              <span className="font-semibold text-red-700">
                {locale === 'zh'
                  ? `FMC §541.5 逾期开票 ${summary.fmcLateContainerCount} 柜（可全额免付 ${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)}）`
                  : `FMC §541.5 Late Invoice: ${summary.fmcLateContainerCount} cntr (${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} statutory waiver)`}
              </span>
            ) : locale === 'zh' ? (
              '点击下方任意箱号，直接在逐日日历上点选抗辩日'
            ) : (
              'Click any container below to inspect & dispute days live'
            )}
          </p>
        </div>
      </section>

      {/* Action Toolbar */}
      <section className="rounded-lg border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleFileUpload(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Upload className="h-3.5 w-3.5" />
              {locale === 'zh' ? '导入船东 Excel / CSV' : 'Import Carrier Excel / CSV'}
            </button>
            <button
              type="button"
              onClick={() => setPasteOpen((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                pasteOpen
                  ? 'border-zinc-900 bg-zinc-900 text-white'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              {locale === 'zh' ? '粘贴多柜表格' : 'Paste Rows'}
            </button>
            <button
              type="button"
              onClick={onLoadDemo}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <FileText className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '载入 4 柜美西示例' : 'Load 4-Cntr Demo'}
            </button>
            <button
              type="button"
              onClick={handleAddRow}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {locale === 'zh' ? '新增箱行' : 'Add Row'}
            </button>
            <button
              type="button"
              onClick={() => void downloadSampleDDBatchXlsx()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '下载模板 (.xlsx)' : 'Sample .xlsx'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyDisputeText()}
              disabled={rows.length === 0}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
              )}
              {copied
                ? locale === 'zh'
                  ? '已复制双语抗辩函'
                  : 'Copied!'
                : locale === 'zh'
                  ? '复制多柜抗辩函'
                  : 'Copy Dispute Letter'}
            </button>
            <button
              type="button"
              onClick={() => void handleExportXlsx()}
              disabled={rows.length === 0 || exporting}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {locale === 'zh' ? '导出多柜核减单 (.xlsx)' : 'Export .xlsx'}
            </button>
          </div>
        </div>

        {/* Inline Paste Drawer */}
        {pasteOpen && (
          <div className="border-b border-slate-200 bg-slate-50/70 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                {locale === 'zh'
                  ? '直接粘贴从 Maersk / MSC / COSCO 账单或 Excel 复制的多柜行（支持中英文表头或无表头：箱号 + 卸船日 + [可提日] + 提重日 + 还空日 + 实收金额）：'
                  : 'Paste multi-container rows directly from carrier Excel/CSV/Email (supports ISO, YYYY/M/D, MM/DD/YYYY dates):'}
              </p>
              <button
                type="button"
                onClick={() => setPasteText(DD_BATCH_PASTE_SAMPLE)}
                className="cursor-pointer text-xs font-semibold text-teal-700 hover:underline"
              >
                {locale === 'zh' ? '填入 4 柜示例文本' : 'Insert 4-Cntr Sample'}
              </button>
            </div>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={4}
              placeholder={DD_BATCH_PASTE_SAMPLE}
              className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-800 outline-none focus:border-teal-500"
            />
            <div className="mt-2.5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => handleApplyPaste('append')}
                className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {locale === 'zh' ? '追加到末尾' : 'Append Rows'}
              </button>
              <button
                type="button"
                onClick={() => handleApplyPaste('replace')}
                className="cursor-pointer rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
              >
                {locale === 'zh' ? '替换当前箱单' : 'Replace List'}
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Multi-Container Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="px-3 py-2.5">{locale === 'zh' ? '箱号 (Container No.)' : 'Container No.'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? '卸船日' : 'Discharge'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? 'FMC 可提日' : 'Available'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? '提重日' : 'Gate-Out'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? '还空日' : 'Empty Return'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? '开票日 (FMC 30日)' : 'Inv Date (§541.7)'}</th>
                <th className="px-2 py-2.5 text-right">{locale === 'zh' ? `船东实收 (${ccy})` : `Billed (${ccy})`}</th>
                <th className="px-2 py-2.5 text-right">{locale === 'zh' ? '规则复算' : 'Strict Tariff'}</th>
                <th className="px-2 py-2.5 text-right">{locale === 'zh' ? '核定应付' : 'Audited'}</th>
                <th className="px-2 py-2.5 text-right">{locale === 'zh' ? '可核减额' : 'Recoverable'}</th>
                <th className="px-2 py-2.5">{locale === 'zh' ? '状态 / 逐日下钻' : 'Status / Drill'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.containers.map((item) => {
                const selected = activeContainer?.row.id === item.row.id
                const disputedCount = item.row.disputedDays?.length ?? 0
                return (
                  <tr
                    key={item.row.id}
                    onClick={() => onSelectRow(item.row.id)}
                    className={`cursor-pointer transition ${
                      selected
                        ? 'bg-teal-50/70'
                        : item.status === 'overbilled'
                          ? 'bg-rose-50/25 hover:bg-rose-50/50'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        value={item.row.containerNo}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, { containerNo: e.target.value.toUpperCase() })
                        }
                        className="w-28 rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs font-bold text-slate-900 hover:border-slate-200 focus:border-teal-500 focus:bg-white focus:outline-none"
                      />
                      {(() => {
                        const iso = validateIsoContainerNo(item.row.containerNo)
                        return (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            {iso.carrierHint && (
                              <span className="rounded bg-slate-100 px-1 py-0.2 text-[9px] font-bold text-slate-600">
                                {iso.carrierHint}
                              </span>
                            )}
                            {iso.formatValid && iso.checkDigitValid && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1 py-0.2 text-[9px] font-bold text-emerald-700"
                                title="ISO 6346 Check Digit Verified"
                              >
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                ISO✓
                              </span>
                            )}
                            {iso.formatValid && !iso.checkDigitValid && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (iso.ownerCode && iso.category && iso.serial && iso.expectedCheckDigit !== undefined) {
                                    handleUpdateRow(item.row.id, {
                                      containerNo: `${iso.ownerCode}${iso.category}${iso.serial}${iso.expectedCheckDigit}`,
                                    })
                                  }
                                }}
                                title={
                                  locale === 'zh'
                                    ? `ISO 6346 校验位异常（应为 ${iso.expectedCheckDigit}），点击可一键修正`
                                    : `ISO 6346 check-digit mismatch (expected ${iso.expectedCheckDigit}); click to fix`
                                }
                                className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-amber-100 px-1 py-0.2 text-[9px] font-bold text-amber-900 hover:bg-amber-200"
                              >
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {locale === 'zh'
                                  ? `校验位应为${iso.expectedCheckDigit}`
                                  : `Chk:${iso.expectedCheckDigit}`}
                              </button>
                            )}
                          </div>
                        )
                      })()}
                      {item.row.note && (
                        <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-slate-500">
                          {item.row.note}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={item.row.dischargeDate}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, { dischargeDate: e.target.value })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700"
                      />
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={item.row.availableDate ?? ''}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, {
                            availableDate: e.target.value || undefined,
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700"
                      />
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={item.row.gateOutFullDate}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, { gateOutFullDate: e.target.value })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700"
                      />
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={item.row.emptyReturnDate}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, { emptyReturnDate: e.target.value })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700"
                      />
                    </td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="date"
                        value={item.row.invoiceIssueDate ?? ''}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, {
                            invoiceIssueDate: e.target.value || undefined,
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[11px] text-slate-700"
                      />
                      {item.fmcObligationEliminated ? (
                        <div className="mt-0.5 whitespace-nowrap rounded border border-red-200 bg-red-50 px-1 py-0.5 text-[10px] font-semibold text-red-700">
                          {locale === 'zh'
                            ? `§541.5 逾期 +${item.fmcDaysOverdue}天`
                            : `§541.5 Late +${item.fmcDaysOverdue}d`}
                        </div>
                      ) : item.fmcDaysToInvoice !== undefined ? (
                        <div className="mt-0.5 whitespace-nowrap text-[10px] text-zinc-400">
                          {item.fmcDaysToInvoice}/30d ✓
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="number"
                        min={0}
                        step="10"
                        value={item.row.billedAmount}
                        onChange={(e) =>
                          handleUpdateRow(item.row.id, {
                            billedAmount: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-20 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-xs font-semibold text-slate-900"
                      />
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-slate-700 whitespace-nowrap">
                      {item.calculation ? formatMoney(item.strictMinor, ccy) : '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold text-teal-800 whitespace-nowrap">
                      {item.calculation ? formatMoney(item.auditedMinor, ccy) : '—'}
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-bold whitespace-nowrap">
                      {item.recoverableMinor > 0 ? (
                        <span className="text-rose-700">
                          -{formatMoney(item.recoverableMinor, ccy)}
                        </span>
                      ) : (
                        <span className="text-slate-400">0.00</span>
                      )}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {item.status === 'overbilled' && (
                          <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                            {locale === 'zh' ? '多收可核减' : 'Overbilled'}
                          </span>
                        )}
                        {item.status === 'clean' && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            {locale === 'zh' ? '核对相符' : 'Verified'}
                          </span>
                        )}
                        {item.status === 'underbilled' && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {locale === 'zh' ? '低于牌价' : 'Below Tariff'}
                          </span>
                        )}
                        {item.status === 'invalid' && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            {locale === 'zh' ? '日期倒挂' : 'Invalid Dates'}
                          </span>
                        )}
                        {disputedCount > 0 && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {disputedCount}d
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onSelectRow(item.row.id)
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                            selected
                              ? 'bg-teal-600 text-white'
                              : 'text-teal-700 hover:bg-teal-50'
                          }`}
                          title={locale === 'zh' ? '在下方展开逐日日历' : 'Inspect day-by-day calendar'}
                        >
                          <CalendarDays className="h-3 w-3" />
                          {locale === 'zh' ? '日历' : 'Days'}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDeleteRow(item.row.id)
                          }}
                          className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label="Delete container"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Interactive Day-by-Day Drilldown for the Selected Container */}
      {activeContainer && activeContainer.calculation && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs text-zinc-800">
            <div className="flex items-center gap-2 font-medium">
              <CalendarDays className="h-4 w-4 text-zinc-500" />
              <span>
                {locale === 'zh'
                  ? `当前正在逐日核查箱号：${activeContainer.row.containerNo}（在下方点击任意计费日即可增减抗辩豁免，上方多柜汇总将实时联动重算）`
                  : `Inspecting Container ${activeContainer.row.containerNo} — click any billable day below to toggle dispute waiver and update batch totals live`}
              </span>
            </div>
            <span className="num-tabular font-semibold text-red-700">
              {locale === 'zh' ? '单箱可核减：' : 'Container Credit: '}
              {formatMoney(activeContainer.recoverableMinor, ccy)}
            </span>
          </div>

          <DDTimelineGrid
            locale={locale}
            result={activeContainer.calculation}
            disputedDays={activeContainer.row.disputedDays ?? []}
            onToggleDisputedDay={(date, reason) =>
              handleToggleDisputedDay(activeContainer.row.id, date, reason)
            }
            onUpdateDisputedDay={(date, patch) =>
              handleUpdateDisputedDay(activeContainer.row.id, date, patch)
            }
            onClearDisputes={() => handleUpdateRow(activeContainer.row.id, { disputedDays: [] })}
          />
        </div>
      )}
    </div>
  )
}
