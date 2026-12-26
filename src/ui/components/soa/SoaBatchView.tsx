import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Layers,
  ScrollText,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingDown,
} from 'lucide-react'
import type { RulesPack } from '@/rules/types'
import { runBatchSoaAudit, type BatchShipmentAuditItem } from '@/domain/audit/batchAudit'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import type {
  BillLineItem,
  CustomPolicyRule,
  PriorLedgerReference,
  ShipmentContext,
} from '@/domain/audit/types'
import { formatMoney } from '@/domain/primitives/money'
import {
  buildBatchSoaDisputeText,
  buildBatchSoaXlsxBuffer,
} from '@/exporters/batchDisputeExport'
import { downloadSampleSoaXlsx, triggerLocalDownload } from '@/importers/sampleFiles'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { CATEGORY_LABELS, type Locale } from '../../i18n'

interface SoaBatchViewProps {
  locale: Locale
  forwarderName: string
  defaultShipment: ShipmentContext
  billItems: BillLineItem[]
  perBlOverrides: Record<string, Partial<ShipmentContext>>
  priorLedgerRefs: PriorLedgerReference[]
  contractRateCards: ContractRateCard[]
  customPolicies?: CustomPolicyRule[]
  rulesPack: RulesPack
  onLoadDemo: () => void
  onOpenImportModal: () => void
  onDrillIntoShipment: (item: BatchShipmentAuditItem) => void
  onArchiveAllToLedger?: (
    shipments: BatchShipmentAuditItem[],
  ) => Promise<{ added: number; skipped: number }>
}

export function SoaBatchView({
  locale,
  forwarderName,
  defaultShipment,
  billItems,
  perBlOverrides,
  priorLedgerRefs,
  contractRateCards,
  customPolicies = [],
  rulesPack,
  onLoadDemo,
  onOpenImportModal,
  onDrillIntoShipment,
  onArchiveAllToLedger,
}: SoaBatchViewProps) {
  const [expandedBl, setExpandedBl] = useState<string | null>(null)
  const [rateCardMode, setRateCardMode] = useState<'auto' | 'off' | string>('auto')
  const [copied, setCopied] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [archiveFeedback, setArchiveFeedback] = useState<string | null>(null)
  const [blQuery, setBlQuery] = useState('')
  const [blFilter, setBlFilter] = useState<'all' | 'flagged' | 'contract' | 'r8'>('all')
  const activePolicyCount = customPolicies.filter((p) => p.enabled).length

  const batchReport = useMemo(
    () =>
      runBatchSoaAudit({
        defaultShipment,
        billItems,
        perBlOverrides,
        priorLedgerRefs,
        contractRateCards: rateCardMode === 'off' ? [] : contractRateCards,
        forcedRateCardId:
          rateCardMode !== 'auto' && rateCardMode !== 'off' ? rateCardMode : undefined,
        customPolicies,
        rulesPack,
      }),
    [
      defaultShipment,
      billItems,
      perBlOverrides,
      priorLedgerRefs,
      contractRateCards,
      rateCardMode,
      customPolicies,
      rulesPack,
    ],
  )

  const ccy = batchReport.settlementCurrency
  const savingPct =
    batchReport.totalBilledMinor > 0
      ? ((batchReport.totalHardDisputedMinor / batchReport.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const handleCopyBatchText = async () => {
    const text = buildBatchSoaDisputeText(batchReport, forwarderName, locale)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleExportBatchXlsx = async () => {
    setExporting(true)
    try {
      const buf = await buildBatchSoaXlsxBuffer(batchReport, forwarderName, locale)
      const blob = new Blob([buf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      triggerLocalDownload(
        blob,
        `FreightLint-Monthly-SOA-Dispute-${new Date().toISOString().slice(0, 10)}.xlsx`,
      )
    } finally {
      setExporting(false)
    }
  }

  const r8Hits = batchReport.shipments.reduce(
    (sum, s) => sum + s.report.findings.filter((f) => f.category === 'prior_duplicate').length,
    0,
  )

  const filteredShipments = useMemo(() => {
    const q = blQuery.trim().toLowerCase()
    return batchReport.shipments.filter((s) => {
      if (blFilter === 'flagged' && !s.hasIssues) return false
      if (blFilter === 'contract' && !s.matchedRateCardName) return false
      if (blFilter === 'r8' && !s.report.findings.some((f) => f.category === 'prior_duplicate')) {
        return false
      }
      if (!q) return true
      return (
        s.blNo.toLowerCase().includes(q) ||
        (s.shipment.originPortCode ?? '').toLowerCase().includes(q) ||
        (s.matchedRateCardName ?? '').toLowerCase().includes(q)
      )
    })
  }, [batchReport.shipments, blQuery, blFilter])

  const handleArchiveAll = async () => {
    if (!onArchiveAllToLedger || batchReport.shipments.length === 0) return
    setArchiving(true)
    setArchiveFeedback(null)
    try {
      const res = await onArchiveAllToLedger(batchReport.shipments)
      setArchiveFeedback(
        locale === 'zh'
          ? `已批量归档 ${res.added} 票至本地台账${res.skipped > 0 ? `（自动跳过 ${res.skipped} 票已存在单号）` : ''}，次月 R8 跨月防重将自动比对！`
          : `Archived ${res.added} B/L(s) to local ledger${res.skipped > 0 ? ` (${res.skipped} duplicate(s) skipped)` : ''} for R8 cross-month screening.`,
      )
    } finally {
      setArchiving(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-teal-400">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900">
                {locale === 'zh'
                  ? '货代月结对账单 (SOA) 多票批量审计台'
                  : 'Monthly Statement of Account (SOA) Batch Auditor'}
              </h1>
              <span className="rounded bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800">
                R1–R14
              </span>
              {activePolicyCount > 0 && (
                <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                  {locale === 'zh'
                    ? `R14 红线 ${activePolicyCount} 条生效`
                    : `R14: ${activePolicyCount} Policy Active`}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {locale === 'zh'
                ? '按提单号 / 业务单号自动拆分月结表，逐票跑 14 大确定性审计规则（含 R4 协议价 + R7/R11 空运泡重 + R8 跨月防重 + R9–R14 陷阱/航线/税点/企业红线）。'
                : 'Auto-splits multi-shipment Monthly SOAs by B/L No. and runs all 14 deterministic audit rules (R1–R14 including R4 contracts, R8 prior-ledger, R12/R13 lane/VAT & R14 company policies).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Sparkles className="h-3.5 w-3.5 text-teal-600" />
            {locale === 'zh'
              ? `载入 5 票月结示例 (${MONTHLY_SOA_DEMO.periodLabel})`
              : `Load 5-B/L SOA Demo`}
          </button>

          <button
            type="button"
            onClick={onOpenImportModal}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {locale === 'zh' ? '导入月结 Excel / CSV / PDF' : 'Import SOA File'}
          </button>

          <button
            type="button"
            onClick={() => void downloadSampleSoaXlsx()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-slate-400" />
            {locale === 'zh' ? '下载模板 (.xlsx)' : 'Sample .xlsx'}
          </button>

          <button
            type="button"
            disabled={batchReport.totalShipments === 0}
            onClick={() => void handleCopyBatchText()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                {locale === 'zh' ? '已复制汇总' : 'Copied'}
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" />
                {locale === 'zh' ? '复制月结核减话术' : 'Copy Summary'}
              </>
            )}
          </button>

          {onArchiveAllToLedger && (
            <button
              type="button"
              disabled={batchReport.totalShipments === 0 || archiving}
              onClick={() => void handleArchiveAll()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-40"
            >
              <Archive className="h-3.5 w-3.5" />
              {archiving
                ? locale === 'zh'
                  ? '归档中...'
                  : 'Archiving...'
                : locale === 'zh'
                  ? `批量归档台账 (${batchReport.totalShipments})`
                  : `Archive All (${batchReport.totalShipments})`}
            </button>
          )}

          <button
            type="button"
            disabled={batchReport.totalShipments === 0 || exporting}
            onClick={() => void handleExportBatchXlsx()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-teal-400" />
            {exporting
              ? locale === 'zh'
                ? '导出中...'
                : 'Exporting...'
              : locale === 'zh'
                ? '导出月结核减 Excel'
                : 'Export SOA .xlsx'}
          </button>
        </div>
      </section>

      {archiveFeedback && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {archiveFeedback}
          </span>
          <button
            type="button"
            onClick={() => setArchiveFeedback(null)}
            className="cursor-pointer text-[11px] text-emerald-700 hover:underline"
          >
            {locale === 'zh' ? '知道了' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* R4 Contract Rate Card Auto-Match + R8 Prior-Ledger Firewall Strips */}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-2.5 text-xs text-indigo-950">
          <div className="flex items-center gap-2 font-semibold">
            <ScrollText className="h-4 w-4 shrink-0 text-indigo-600" />
            <span>
              {locale === 'zh'
                ? `R4 协议价目表对账（已自动命中 ${batchReport.matchedContractShipments}/${batchReport.totalShipments} 票）`
                : `R4 Contract Rate Card Audit (${batchReport.matchedContractShipments}/${batchReport.totalShipments} matched)`}
            </span>
          </div>
          <select
            value={rateCardMode}
            onChange={(e) => setRateCardMode(e.target.value)}
            className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
          >
            <option value="auto">
              {locale === 'zh'
                ? `自动按港口/柜型匹配 (${contractRateCards.length} 套)`
                : `Auto-match (${contractRateCards.length} cards)`}
            </option>
            <option value="off">
              {locale === 'zh' ? '关闭协议价 R4 比对' : 'Disable R4 Contract Check'}
            </option>
            {contractRateCards.map((c) => (
              <option key={c.id} value={c.id}>
                {locale === 'zh' ? `强制套用：${c.name}` : `Force: ${c.name}`}
              </option>
            ))}
          </select>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            r8Hits > 0
              ? 'border-rose-300 bg-rose-50 text-rose-900'
              : 'border-slate-200 bg-white text-slate-600'
          }`}
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className={`h-4 w-4 shrink-0 ${r8Hits > 0 ? 'text-rose-600' : 'text-teal-600'}`} />
            <span className="font-semibold">
              {r8Hits > 0
                ? locale === 'zh'
                  ? `R8 跨月防重防火墙已拦截 ${r8Hits} 条疑似重复请款！`
                  : `R8 Firewall caught ${r8Hits} potential double-billed line(s)!`
                : locale === 'zh'
                  ? `R8 跨月防重防火墙：自动比对台账 ${priorLedgerRefs.length} 票历史单号`
                  : `R8 Firewall: screening ${priorLedgerRefs.length} archived ledger shipment(s)`}
            </span>
          </div>
        </div>
      </div>

      {/* 4-Card Batch KPI Strip */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">
            {locale === 'zh' ? '月结提单总数' : 'Total SOA Shipments'}
          </p>
          <p className="num-tabular mt-1.5 text-2xl font-bold text-slate-900">
            {batchReport.totalShipments}{' '}
            <span className="text-sm font-medium text-slate-400">
              {locale === 'zh' ? '票' : 'B/Ls'}
            </span>
          </p>
          <p className="num-tabular mt-1 text-xs text-slate-500">
            <span className="font-semibold text-rose-700">
              {batchReport.flaggedShipments} {locale === 'zh' ? '票异常' : 'flagged'}
            </span>{' '}
            ·{' '}
            <span className="font-semibold text-emerald-700">
              {batchReport.cleanShipments} {locale === 'zh' ? '票正常' : 'clean'}
            </span>{' '}
            · {batchReport.totalLines} {locale === 'zh' ? '行明细' : 'lines'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <p className="text-xs font-medium text-slate-500">
            {locale === 'zh' ? '月结实列总额' : 'Total SOA Invoiced'}
          </p>
          <p className="num-tabular mt-1.5 text-2xl font-bold text-slate-900">
            {formatMoney(batchReport.totalBilledMinor, ccy)}
          </p>
          <p className="mt-1 text-xs text-slate-400">{forwarderName}</p>
        </div>

        <div
          className={`rounded-xl border p-4 shadow-2xs ${
            batchReport.totalHardDisputedMinor > 0
              ? 'border-rose-200 bg-rose-50/75'
              : 'border-emerald-200 bg-emerald-50/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <p
              className={`text-xs font-semibold ${
                batchReport.totalHardDisputedMinor > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {locale === 'zh' ? '月结确定性可核减' : 'Total Disputable Savings'}
            </p>
            {batchReport.totalHardDisputedMinor > 0 && (
              <span className="num-tabular inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                <TrendingDown className="h-3 w-3" />−{savingPct}%
              </span>
            )}
          </div>
          <p
            className={`num-tabular mt-1.5 text-2xl font-bold ${
              batchReport.totalHardDisputedMinor > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatMoney(batchReport.totalHardDisputedMinor, ccy)}
          </p>
          <p className="num-tabular mt-1 text-xs text-slate-600">
            {batchReport.counts.error} {locale === 'zh' ? '项硬性异常' : 'errors'} ·{' '}
            {batchReport.counts.warning} {locale === 'zh' ? '项预警' : 'warnings'}
          </p>
        </div>

        <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
          <p className="text-xs font-semibold text-teal-800">
            {locale === 'zh' ? '月结核定建议应付' : 'Audited SOA Payable'}
          </p>
          <p className="num-tabular mt-1.5 text-2xl font-bold text-teal-900">
            {formatMoney(batchReport.auditedPayableMinor, ccy)}
          </p>
          <p className="mt-1 text-xs text-teal-800/80">
            {locale === 'zh' ? '逐票去重封顶后汇总' : 'Sum of per-B/L audited payables'}
          </p>
        </div>
      </section>

      {/* Per-Shipment Accordion Audit Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 px-4 py-3">
          <h2 className="text-xs font-bold text-slate-900">
            {locale === 'zh'
              ? `按提单号拆分审计清单（显示 ${filteredShipments.length} / ${batchReport.shipments.length} 票 · 点击展开明细）`
              : `Per-Shipment Audit Breakdown (${filteredShipments.length} / ${batchReport.shipments.length} B/Ls)`}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={blQuery}
                onChange={(e) => setBlQuery(e.target.value)}
                placeholder={locale === 'zh' ? '搜提单号 / 港口...' : 'Filter B/L / Port...'}
                className="w-44 rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2 text-xs text-slate-800 focus:border-teal-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', zh: '全部', en: 'All' },
                  { id: 'flagged', zh: '仅异常票', en: 'Flagged' },
                  { id: 'contract', zh: '命中协议价', en: 'Contract' },
                  { id: 'r8', zh: 'R8 跨月重收', en: 'R8 Dup' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBlFilter(tab.id)}
                  className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                    blFilter === tab.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {locale === 'zh' ? tab.zh : tab.en}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredShipments.map((s) => {
            const isOpen = expandedBl === s.blNo
            const hasHardError = s.report.counts.error > 0
            const hasWarning = s.report.counts.warning > 0
            const categories = Array.from(new Set(s.report.findings.map((f) => f.category)))

            return (
              <div key={s.blNo} className="bg-white">
                <div
                  onClick={() => setExpandedBl(isOpen ? null : s.blNo)}
                  className={`flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-slate-50 ${
                    hasHardError
                      ? 'border-l-4 border-l-rose-500'
                      : hasWarning
                        ? 'border-l-4 border-l-amber-500'
                        : 'border-l-4 border-l-emerald-400'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">
                          {s.blNo}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {s.shipment.incoterm} ·{' '}
                          {s.shipment.transportMode === 'LCL'
                            ? `LCL ${s.shipment.volumeCbm ?? '?'} CBM`
                            : s.shipment.transportMode === 'AIR'
                              ? `AIR ${s.shipment.actualGrossWeightKg ?? '?'} KG`
                              : `${s.shipment.containerCount}×${s.shipment.containerSize ?? '40HQ'}`}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {s.billItems.length} {locale === 'zh' ? '行' : 'lines'}
                        </span>
                        {s.matchedRateCardName && (
                          <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {locale === 'zh' ? '协议：' : 'Card: '}
                            {s.matchedRateCardName}
                          </span>
                        )}
                      </div>
                      {categories.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {categories.map((cat) => (
                            <span
                              key={cat}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                cat === 'prior_duplicate'
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-rose-50 text-rose-800'
                              }`}
                            >
                              {CATEGORY_LABELS[locale][cat]}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">
                        {locale === 'zh' ? '账单实收' : 'Invoiced'}
                      </div>
                      <div className="num-tabular font-semibold text-slate-800">
                        {formatMoney(s.report.totalBilledMinor, ccy)}
                      </div>
                    </div>

                    <div className="min-w-[96px] text-right">
                      <div className="text-[10px] text-slate-400">
                        {locale === 'zh' ? '建议核减' : 'Disputed'}
                      </div>
                      <div
                        className={`num-tabular font-bold ${
                          s.report.totalHardDisputedMinor > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {s.report.totalHardDisputedMinor > 0
                          ? `−${formatMoney(s.report.totalHardDisputedMinor, ccy)}`
                          : '0.00'}
                      </div>
                    </div>

                    <div className="min-w-[82px]">
                      {!s.hasIssues ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {locale === 'zh' ? '正常' : 'Clean'}
                        </span>
                      ) : hasHardError ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-[11px] font-bold text-rose-800">
                          <AlertOctagon className="h-3.5 w-3.5" />
                          {s.report.findings.length} {locale === 'zh' ? '项异常' : 'issues'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {s.report.findings.length} {locale === 'zh' ? '项预警' : 'warn'}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDrillIntoShipment(s)
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {locale === 'zh' ? '单票深查' : 'Inspect'}
                    </button>
                  </div>
                </div>

                {/* Expanded Findings Drawer */}
                {isOpen && (
                  <div className="border-t border-slate-100 bg-slate-50/70 px-6 py-3">
                    {s.report.findings.length === 0 ? (
                      <p className="text-xs text-emerald-700">
                        {locale === 'zh'
                          ? '该提单所有费用均通过 R1–R14 校验，未发现多收或重复计费。'
                          : 'All charges on this B/L passed R1–R14 deterministic audit checks.'}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {s.report.findings.map((f) => (
                          <li
                            key={f.id}
                            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] font-bold text-slate-400">
                                  {f.ruleId}
                                </span>
                                <span className="font-bold text-slate-900">
                                  {locale === 'zh' ? f.titleZh : f.titleEn}
                                </span>
                              </div>
                              {f.disputedAmountMinor > 0 && (
                                <span className="num-tabular font-bold text-rose-700">
                                  −{formatMoney(f.disputedAmountMinor, ccy)}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-slate-600">
                              {locale === 'zh' ? f.detailZh : f.detailEn}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
