import { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Award,
  BarChart3,
  Check,
  Clock,
  Database,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react'
import {
  computeLedgerAnalytics,
  getEffectiveDisputeStatus,
  getEffectiveRealizedMinor,
  parseLedgerBackup,
  serializeLedgerBackup,
  type ForwarderGrade,
  type LedgerDisputeStatus,
  type LedgerRecord,
} from '@/storage/auditLedger'
import { formatMoney, fromMinor, toMinor } from '@/domain/primitives/money'
import { computeLedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { computeSpendIntelligence } from '@/domain/analytics/spendIntelligence'
import { buildLedgerManagementWorkbook } from '@/exporters/ledgerAnalyticsExport'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { CATEGORY_LABELS, type Locale } from '../../i18n'
import { ExecutiveAuditReportModal } from './ExecutiveAuditReportModal'
import { LedgerAnalyticsCharts } from './LedgerAnalyticsCharts'
import { MonthEndAccrualPanel } from './MonthEndAccrualPanel'

function getGradeBadgeClass(grade: ForwarderGrade): string {
  if (grade === 'A+' || grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (grade === 'B') return 'border-zinc-200 bg-zinc-50 text-zinc-700'
  if (grade === 'C') return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-red-200 bg-red-50 text-red-700'
}

const STATUS_META: Record<
  LedgerDisputeStatus,
  { zh: string; en: string; cls: string }
> = {
  pending: {
    zh: '待发异议',
    en: 'Pending',
    cls: 'border-zinc-200 bg-zinc-50 text-zinc-700',
  },
  disputing: {
    zh: '交涉核减中',
    en: 'Disputing',
    cls: 'border-amber-200 bg-amber-50/80 text-amber-800',
  },
  recovered: {
    zh: '已追回核减',
    en: 'Recovered',
    cls: 'border-emerald-200 bg-emerald-50/80 text-emerald-800',
  },
  settled: {
    zh: '已对账结清',
    en: 'Settled',
    cls: 'border-zinc-300 bg-zinc-100 text-zinc-800',
  },
}

interface LedgerViewProps {
  locale: Locale
  records: LedgerRecord[]
  onReopenRecord: (record: LedgerRecord) => void
  onUpdateStatus?: (id: string, status: LedgerDisputeStatus) => void
  onUpdateSettlement?: (
    id: string,
    patch: {
      disputeStatus?: LedgerDisputeStatus
      actualRecoveredMinor?: number | null
      creditNoteRef?: string | null
      settledAt?: string | null
    },
  ) => void
  onDeleteRecord: (id: string) => void
  onClearAll: () => void
  onRestoreBackup: (records: LedgerRecord[], mode: 'merge' | 'replace') => Promise<void>
}

export function LedgerView({
  locale,
  records,
  onReopenRecord,
  onUpdateStatus,
  onUpdateSettlement,
  onDeleteRecord,
  onClearAll,
  onRestoreBackup,
}: LedgerViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [exportingXlsx, setExportingXlsx] = useState(false)
  const [backupMsg, setBackupMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | LedgerDisputeStatus>('all')
  const [editingRecId, setEditingRecId] = useState<string | null>(null)
  const [editRecoveredMajor, setEditRecoveredMajor] = useState('')
  const [editCnRef, setEditCnRef] = useState('')
  const [cfoReportOpen, setCfoReportOpen] = useState(false)

  const startEditSettlement = (rec: LedgerRecord) => {
    const curMinor = getEffectiveRealizedMinor(rec)
    setEditingRecId(rec.id)
    setEditRecoveredMajor(
      rec.actualRecoveredMinor !== undefined
        ? String(fromMinor(rec.actualRecoveredMinor, rec.settlementCurrency))
        : curMinor > 0
          ? String(fromMinor(curMinor, rec.settlementCurrency))
          : String(fromMinor(rec.totalHardDisputedMinor, rec.settlementCurrency)),
    )
    setEditCnRef(rec.creditNoteRef ?? '')
  }

  const saveEditSettlement = (rec: LedgerRecord) => {
    const trimmed = editRecoveredMajor.trim()
    const parsed = trimmed === '' ? null : Number(trimmed)
    const minor =
      parsed !== null && Number.isFinite(parsed) && parsed >= 0
        ? toMinor(parsed, rec.settlementCurrency)
        : null
    const nextStatus: LedgerDisputeStatus | undefined =
      minor !== null && minor > 0 && getEffectiveDisputeStatus(rec) === 'disputing'
        ? 'recovered'
        : undefined
    onUpdateSettlement?.(rec.id, {
      actualRecoveredMinor: minor,
      creditNoteRef: editCnRef.trim() || null,
      ...(nextStatus ? { disputeStatus: nextStatus } : {}),
    })
    setEditingRecId(null)
  }

  const analytics = useMemo(() => computeLedgerAnalytics(records), [records])
  const spendIntel = useMemo(
    () => computeSpendIntelligence(records, analytics.forwarderStats),
    [records, analytics.forwarderStats],
  )
  const visualAnalytics = useMemo(() => computeLedgerVisualAnalytics(records), [records])
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return records.filter((rec) => {
      const status = getEffectiveDisputeStatus(rec)
      if (statusFilter !== 'all' && status !== statusFilter) return false
      if (!q) return true
      return (
        rec.shipmentRef.toLowerCase().includes(q) ||
        rec.forwarderName.toLowerCase().includes(q) ||
        rec.incoterm.toLowerCase().includes(q) ||
        (rec.originPortCode ?? '').toLowerCase().includes(q)
      )
    })
  }, [records, searchQuery, statusFilter])
  const maxCategoryCount = useMemo(
    () => Math.max(1, ...analytics.categoryBreakdown.map((c) => c.count)),
    [analytics.categoryBreakdown],
  )

  const handleExportManagementXlsx = async () => {
    setExportingXlsx(true)
    try {
      const blob = await buildLedgerManagementWorkbook(records, locale)
      const dateTag = new Date().toISOString().slice(0, 10)
      triggerLocalDownload(blob, `FreightLint-Forwarder-Scorecard-${dateTag}.xlsx`)
    } finally {
      setExportingXlsx(false)
    }
  }

  const handleExportBackup = () => {
    const json = serializeLedgerBackup(records)
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    const dateTag = new Date().toISOString().slice(0, 10)
    triggerLocalDownload(blob, `freightlint-ledger-backup-${dateTag}.json`)
    setBackupMsg({
      type: 'ok',
      text:
        locale === 'zh'
          ? `已导出 ${records.length} 条本地审计记录备份 JSON。`
          : `Exported ${records.length} ledger records to JSON backup.`,
    })
  }

  const handleImportFile = async (file: File) => {
    setBackupMsg(null)
    try {
      const raw = await file.text()
      const parsed = parseLedgerBackup(raw)
      if (parsed.length === 0) {
        throw new Error('Backup contains 0 valid records')
      }
      await onRestoreBackup(parsed, 'merge')
      setBackupMsg({
        type: 'ok',
        text:
          locale === 'zh'
            ? `已合并导入 ${parsed.length} 条历史台账记录。`
            : `Successfully merged ${parsed.length} records into local ledger.`,
      })
    } catch {
      setBackupMsg({
        type: 'err',
        text:
          locale === 'zh'
            ? '备份文件无效，请选择由 FreightLint 导出的 .json 台账备份文件。'
            : 'Invalid backup file. Please choose a FreightLint ledger JSON backup.',
      })
    }
  }

  const kpiColClass =
    analytics.savingsByCurrency.length + 1 <= 2
      ? 'sm:grid-cols-2 lg:divide-x'
      : analytics.savingsByCurrency.length + 1 === 3
        ? 'sm:grid-cols-2 lg:grid-cols-3 lg:divide-x'
        : 'sm:grid-cols-2 lg:grid-cols-4 lg:divide-x'

  return (
    <div className="space-y-3.5">
      {/* Header + Backup Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-950 text-white">
            <Database className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-zinc-950">
              {locale === 'zh'
                ? '本地历史审计台账与货代风控看板 (IndexedDB)'
                : 'Local Audit Ledger & Forwarder Analytics (IndexedDB)'}
            </h1>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500">
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh'
                ? '数据持久保存在当前浏览器 IndexedDB 中，可随时导出 JSON 备份跨设备迁移。'
                : 'Persisted locally in your browser IndexedDB. Export JSON backups anytime to migrate across devices.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleImportFile(f)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <Upload className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '导入 JSON 恢复' : 'Restore JSON'}
          </button>
          <button
            type="button"
            disabled={records.length === 0}
            onClick={handleExportBackup}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '导出全量备份 JSON' : 'Backup JSON'}
          </button>
          <button
            type="button"
            disabled={records.length === 0}
            onClick={() => setCfoReportOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5 text-zinc-500" />
            {locale === 'zh' ? 'CFO 季度报告 (A4)' : 'CFO Report (A4)'}
          </button>
          <button
            type="button"
            disabled={records.length === 0 || exportingXlsx}
            onClick={() => void handleExportManagementXlsx()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {locale === 'zh' ? '导出货代评分报表 (.xlsx)' : 'Export Scorecard .xlsx'}
          </button>
          {records.length > 0 &&
            (confirmClear ? (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs">
                <span className="font-medium text-red-800">
                  {locale === 'zh' ? '确认清空？' : 'Clear all?'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll()
                    setConfirmClear(false)
                  }}
                  className="cursor-pointer rounded bg-red-700 px-2 py-0.5 font-semibold text-white hover:bg-red-800"
                >
                  {locale === 'zh' ? '确定' : 'Yes'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="cursor-pointer rounded border border-zinc-200 bg-white px-2 py-0.5 font-medium text-zinc-600"
                >
                  {locale === 'zh' ? '取消' : 'No'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {locale === 'zh' ? '清空' : 'Clear'}
              </button>
            ))}
        </div>
      </section>

      {backupMsg && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-medium ${
            backupMsg.type === 'ok'
              ? 'border-zinc-200 bg-white text-zinc-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{backupMsg.text}</span>
        </div>
      )}

      {records.length === 0 ? (
        <section className="rounded-lg border border-dashed border-zinc-300 bg-white px-6 py-16 text-center">
          <Database className="mx-auto h-9 w-9 text-zinc-300" />
          <h2 className="mt-3 text-sm font-semibold text-zinc-900">
            {locale === 'zh' ? '本地审计台账暂无记录' : 'Your Local Audit Ledger is Empty'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500">
            {locale === 'zh'
              ? '在「单票审计」或「D&D 核查」复核账单后，点击顶部「存入台账」即可归档。随着记录积累，系统将自动统计各家货代的历史多收率与高频异常科目。'
              : 'Click "Save to Ledger" in the top bar after auditing any invoice. FreightLint will automatically track cumulative savings, forwarder overcharge rates, and recurring discrepancy types.'}
          </p>
        </section>
      ) : (
        <>
          {/* Unified Multi-Currency Cumulative Financial Bar */}
          <section
            className={`grid grid-cols-1 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white sm:divide-y-0 ${kpiColClass}`}
          >
            <div className="px-4 py-3.5">
              <p className="text-[11px] font-medium text-zinc-500">
                {locale === 'zh' ? '累计归档审计票数' : 'Total Saved Audits'}
              </p>
              <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
                {analytics.totalAudits}
              </p>
              <p className="mt-1 text-[11px] text-zinc-400">
                {locale === 'zh'
                  ? `涉及 ${analytics.forwarderStats.length} 组货代 / 币种档案`
                  : `Across ${analytics.forwarderStats.length} forwarder profiles`}
              </p>
            </div>

            {analytics.savingsByCurrency.map((item) => {
              const totalSaved = item.totalHardSavedMinor + item.totalDDSavedMinor
              return (
                <div key={item.currency} className="px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-medium text-zinc-500">
                      {locale === 'zh'
                        ? `累计识别可核减 (${item.currency})`
                        : `Cumulative Savings (${item.currency})`}
                    </p>
                    {item.realizedSavedMinor > 0 && (
                      <span className="num-tabular rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                        {locale === 'zh' ? '已追回 ' : 'Realized '}
                        {formatMoney(item.realizedSavedMinor, item.currency)}
                      </span>
                    )}
                  </div>
                  <p
                    className={`num-tabular mt-1.5 text-[22px] font-semibold tracking-tight ${
                      totalSaved > 0 ? 'text-red-700' : 'text-zinc-950'
                    }`}
                  >
                    {formatMoney(totalSaved, item.currency)}
                  </p>
                  <p className="num-tabular mt-1 text-[11px] text-zinc-400">
                    {locale === 'zh' ? '账单核减 ' : 'Bills '}
                    {formatMoney(item.totalHardSavedMinor, item.currency)}
                    {item.totalDDSavedMinor > 0
                      ? ` + D&D ${formatMoney(item.totalDDSavedMinor, item.currency)}`
                      : ''}
                  </p>
                </div>
              )
            })}
          </section>

          {/* Analytics Row: Forwarder Integrity Scorecard + Discrepancy Category & Monthly Trend */}
          <section className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white lg:col-span-7">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                  <Award className="h-3.5 w-3.5 text-zinc-500" />
                  {locale === 'zh'
                    ? '货代合规评分卡（0–100 评级 · 按币种分列）'
                    : 'Forwarder Compliance Scorecard (0–100 Grade · by Currency)'}
                </h2>
                <span className="text-[11px] text-zinc-400">
                  {locale === 'zh' ? '综合多收率、零异常率与异常密度' : 'Weighted by overbill %, clean rate & errors'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                  <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] text-zinc-500">
                    <tr>
                      <th className="px-4 py-2 font-medium">{locale === 'zh' ? '货代 / 高频异常项' : 'Forwarder / Top Issues'}</th>
                      <th className="px-2.5 py-2 text-center font-medium">{locale === 'zh' ? '合规评级' : 'Grade'}</th>
                      <th className="px-2.5 py-2 text-right font-medium">{locale === 'zh' ? '票数 / 正常率' : 'Audits / Clean'}</th>
                      <th className="px-2.5 py-2 text-right font-medium">{locale === 'zh' ? '主张核减 / 实收追回' : 'Claimed / Realized'}</th>
                      <th className="px-4 py-2 text-right font-medium">{locale === 'zh' ? '多收率' : 'Overbill %'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {analytics.forwarderStats.map((stat) => (
                      <tr key={`${stat.forwarderName}-${stat.currency}`} className="bg-white hover:bg-zinc-50/60">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-zinc-900">{stat.forwarderName}</div>
                          {stat.topCategories.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {stat.topCategories.map((cat) => (
                                <span
                                  key={cat}
                                  className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600"
                                >
                                  {CATEGORY_LABELS[locale][cat]}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-center">
                          <span
                            className={`num-tabular inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${getGradeBadgeClass(stat.grade)}`}
                          >
                            {stat.grade} · {stat.integrityScore}
                          </span>
                        </td>
                        <td className="num-tabular whitespace-nowrap px-2.5 py-2.5 text-right text-zinc-700">
                          {stat.auditCount}
                          <span className="ml-1 text-[10px] text-zinc-400">
                            ({stat.cleanRatePct}%)
                          </span>
                        </td>
                        <td className="num-tabular whitespace-nowrap px-2.5 py-2.5 text-right">
                          <div className="font-semibold text-red-700">
                            {formatMoney(stat.totalSavedMinor, stat.currency)}
                          </div>
                          <div className="text-[10px] text-zinc-500">
                            {stat.recoveryRatePct !== null
                              ? `${locale === 'zh' ? '实收 ' : 'Rec. '}${formatMoney(stat.realizedRecoveredMinor, stat.currency)} (${stat.recoveryRatePct}%)`
                              : `/ ${formatMoney(stat.totalBilledMinor, stat.currency)}`}
                          </div>
                        </td>
                        <td className="num-tabular whitespace-nowrap px-4 py-2.5 text-right">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                              stat.overchargeRatePct >= 20
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : stat.overchargeRatePct > 0
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                            }`}
                          >
                            {stat.overchargeRatePct}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-col gap-3.5 lg:col-span-5">
              {/* Recurring Discrepancy Categories */}
              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex items-center gap-1.5 border-b border-zinc-100 pb-2.5">
                  <BarChart3 className="h-3.5 w-3.5 text-zinc-500" />
                  <h2 className="text-xs font-semibold text-zinc-900">
                    {locale === 'zh' ? '高频异常科目分布' : 'Recurring Discrepancy Categories'}
                  </h2>
                </div>

                {analytics.categoryBreakdown.length === 0 ? (
                  <p className="py-6 text-center text-xs text-zinc-400">
                    {locale === 'zh' ? '暂无异常分布数据' : 'No discrepancy categories recorded'}
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {analytics.categoryBreakdown.slice(0, 6).map(({ category, count }) => {
                      const widthPct = Math.max(8, Math.round((count / maxCategoryCount) * 100))
                      return (
                        <div key={category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-zinc-700">
                              {CATEGORY_LABELS[locale][category]}
                            </span>
                            <span className="num-tabular font-semibold text-zinc-900">
                              {count} {locale === 'zh' ? '次' : 'hits'}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                            <div
                              className="h-full rounded-full bg-zinc-900 transition-all"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Monthly Leak & Recovery Trend (Currency-safe) */}
              {analytics.monthlyTrend.length > 0 && (
                <div className="rounded-lg border border-zinc-200 bg-white p-4">
                  <div className="flex items-center gap-1.5 border-b border-zinc-100 pb-2.5">
                    <TrendingUp className="h-3.5 w-3.5 text-zinc-500" />
                    <h2 className="text-xs font-semibold text-zinc-900">
                      {locale === 'zh' ? '月度核减追回趋势' : 'Monthly Recovery Trend'}
                    </h2>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {analytics.monthlyTrend.slice(-6).map((pt) => {
                      const ratio =
                        pt.billedMinor > 0
                          ? Math.min(100, Math.round((pt.savedMinor / pt.billedMinor) * 100))
                          : 0
                      return (
                        <div key={`${pt.month}-${pt.currency}`} className="space-y-1">
                          <div className="num-tabular flex items-center justify-between text-[11px]">
                            <span className="font-mono font-medium text-zinc-700">
                              {pt.month} · {pt.currency} ({pt.auditCount}
                              {locale === 'zh' ? '票' : ''})
                            </span>
                            <span className="font-semibold text-zinc-900">
                              {locale === 'zh' ? '核减 ' : 'Saved '}
                              {formatMoney(pt.savedMinor, pt.currency)} ({ratio}%)
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                            <div
                              className="h-full rounded-full bg-zinc-700 transition-all"
                              style={{ width: `${Math.max(ratio, pt.savedMinor > 0 ? 6 : 0)}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* R1-R20 Rule Savings Pareto & Per-Lane Unit Cost Benchmarks */}
          <LedgerAnalyticsCharts locale={locale} analytics={visualAnalytics} />

          {/* Month-End Freight Accrual & Open Dispute Aging Center */}
          <MonthEndAccrualPanel locale={locale} records={records} />

          {/* Historical Lane Rate-Creep Intelligence (R16) */}
          {spendIntel.chargeCreepTrends.length > 0 && (
            <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <FileText className="h-3.5 w-3.5 text-zinc-500" />
                  <h2 className="text-xs font-semibold text-zinc-900">
                    {locale === 'zh'
                      ? '同航线历史单价漂移追踪 (R16 Rate Creep)'
                      : 'Historical Lane Unit-Price Drift (R16 Rate Creep)'}
                  </h2>
                  {spendIntel.spikingChargeCount > 0 && (
                    <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-700">
                      {locale === 'zh'
                        ? `${spendIntel.spikingChargeCount} 项涨幅 ≥15%`
                        : `${spendIntel.spikingChargeCount} spiking ≥15%`}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-zinc-400">
                  {locale === 'zh'
                    ? '基于本机已归档多票同港口/同柜型单价自动追踪'
                    : 'Auto-tracked across multi-shipment local ledger history'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      <th className="px-4 py-2">{locale === 'zh' ? '费用科目' : 'Charge'}</th>
                      <th className="px-3 py-2">{locale === 'zh' ? '港口 / 形态' : 'Port / Equip'}</th>
                      <th className="px-3 py-2 text-right">{locale === 'zh' ? '样本票数' : 'Shipments'}</th>
                      <th className="px-3 py-2 text-right">{locale === 'zh' ? '早期单价' : 'First Rate'}</th>
                      <th className="px-3 py-2 text-right">{locale === 'zh' ? '中位数' : 'Median'}</th>
                      <th className="px-3 py-2 text-right">{locale === 'zh' ? '最新单价' : 'Latest Rate'}</th>
                      <th className="px-4 py-2 text-right">{locale === 'zh' ? '漂移幅度' : 'Drift'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {spendIntel.chargeCreepTrends.slice(0, 8).map((t) => (
                      <tr key={t.key} className="hover:bg-zinc-50/60">
                        <td className="px-4 py-2 font-medium text-zinc-900">
                          {locale === 'zh' ? t.labelZh : t.labelEn}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-zinc-600">
                          {t.originPortCode} · {t.equipmentLabel}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                          {t.shipmentCount}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                          {formatMoney(t.firstUnitPriceMinor, t.currency)}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                          {formatMoney(t.medianUnitPriceMinor, t.currency)}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2 text-right font-semibold text-zinc-900">
                          {formatMoney(t.latestUnitPriceMinor, t.currency)}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-4 py-2 text-right">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              t.status === 'spiking'
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : t.status === 'rising'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : t.status === 'declining'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                            }`}
                          >
                            {t.driftPct > 0 ? `+${t.driftPct}%` : `${t.driftPct}%`}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Saved Audits List */}
          <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-2.5">
              <h2 className="text-xs font-semibold text-zinc-900">
                {locale === 'zh'
                  ? `历史归档明细 (${filteredRecords.length} / ${records.length})`
                  : `Saved Audit Records (${filteredRecords.length} / ${records.length})`}
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      locale === 'zh' ? '搜索单号 / 货代 / 术语...' : 'Search Ref / Forwarder...'
                    }
                    className="w-48 rounded-md border border-zinc-200 bg-zinc-50 py-1 pl-8 pr-2.5 text-xs text-zinc-800 focus:border-zinc-900 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {(['all', 'disputing', 'recovered', 'settled'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium transition ${
                        statusFilter === st
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                      }`}
                    >
                      {st === 'all'
                        ? locale === 'zh'
                          ? '全部'
                          : 'All'
                        : locale === 'zh'
                          ? STATUS_META[st].zh
                          : STATUS_META[st].en}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] text-zinc-500">
                  <tr>
                    <th className="whitespace-nowrap px-4 py-2.5 font-medium">{locale === 'zh' ? '归档时间' : 'Saved At'}</th>
                    <th className="px-3 py-2.5 font-medium">{locale === 'zh' ? '单号 / 货代 / 条款' : 'Ref / Forwarder / Term'}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{locale === 'zh' ? '账单总额' : 'Invoiced'}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{locale === 'zh' ? '主张核减' : 'Claimed'}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{locale === 'zh' ? '实收追回 / CN 单号' : 'Realized / CN #'}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">{locale === 'zh' ? '关联 D&D' : 'D&D'}</th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">{locale === 'zh' ? '核减闭环状态' : 'Status'}</th>
                    <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">{locale === 'zh' ? '操作' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {filteredRecords.map((rec) => {
                    const status = getEffectiveDisputeStatus(rec)
                    const meta = STATUS_META[status]
                    const realizedMinor = getEffectiveRealizedMinor(rec)
                    const recRate =
                      rec.totalHardDisputedMinor > 0 && realizedMinor > 0
                        ? Math.min(
                            100,
                            Math.round((realizedMinor / rec.totalHardDisputedMinor) * 100),
                          )
                        : null
                    const isEditing = editingRecId === rec.id
                    return (
                      <tr key={rec.id} className="bg-white hover:bg-zinc-50/70">
                        <td className="num-tabular whitespace-nowrap px-4 py-2.5 text-zinc-500">
                          {rec.savedAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-zinc-900">
                              {rec.shipmentRef}
                            </span>
                            {rec.waivedCount && rec.waivedCount > 0 && (
                              <span className="rounded border border-zinc-200 bg-zinc-50 px-1 py-0.5 text-[10px] font-medium text-zinc-600">
                                {locale === 'zh' ? `含 ${rec.waivedCount} 放行` : `${rec.waivedCount} waived`}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-zinc-500">
                            {rec.forwarderName} ·{' '}
                            <span className="font-medium text-zinc-700">{rec.incoterm}</span>
                          </div>
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right font-medium text-zinc-800">
                          {formatMoney(rec.totalBilledMinor, rec.settlementCurrency)}
                        </td>
                        <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold text-red-700">
                          {formatMoney(rec.totalHardDisputedMinor, rec.settlementCurrency)}
                        </td>
                        <td className="num-tabular px-3 py-2.5 text-right">
                          {isEditing ? (
                            <div className="inline-flex flex-col items-end gap-1">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={editRecoveredMajor}
                                  onChange={(e) => setEditRecoveredMajor(e.target.value)}
                                  placeholder={locale === 'zh' ? '实收追回额' : 'Recovered'}
                                  className="num-tabular w-24 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-right text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => saveEditSettlement(rec)}
                                  className="cursor-pointer rounded bg-zinc-950 p-1 text-white hover:bg-zinc-800"
                                  aria-label={locale === 'zh' ? '保存核销' : 'Save recovery'}
                                >
                                  <Check className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingRecId(null)}
                                  className="cursor-pointer rounded border border-zinc-200 bg-white p-1 text-zinc-500 hover:bg-zinc-100"
                                  aria-label={locale === 'zh' ? '取消' : 'Cancel'}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                              <input
                                type="text"
                                value={editCnRef}
                                onChange={(e) => setEditCnRef(e.target.value)}
                                placeholder={locale === 'zh' ? 'CN / 更正单号' : 'Credit Note #'}
                                className="w-36 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 focus:border-zinc-900 focus:outline-none"
                              />
                            </div>
                          ) : (
                            <div className="inline-flex flex-col items-end">
                              <div className="inline-flex items-center gap-1 whitespace-nowrap">
                                <span
                                  className={`whitespace-nowrap font-semibold ${
                                    realizedMinor > 0 ? 'text-emerald-700' : 'text-zinc-400'
                                  }`}
                                >
                                  {realizedMinor > 0
                                    ? formatMoney(realizedMinor, rec.settlementCurrency)
                                    : '—'}
                                </span>
                                {recRate !== null && (
                                  <span className="rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold text-emerald-700">
                                    {recRate}%
                                  </span>
                                )}
                                {onUpdateSettlement && (
                                  <button
                                    type="button"
                                    onClick={() => startEditSettlement(rec)}
                                    title={locale === 'zh' ? '登记实际追回金额与 CN 单号' : 'Record actual CN recovery'}
                                    className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                              {rec.creditNoteRef && (
                                <span className="mt-0.5 font-mono text-[10px] text-zinc-500">
                                  {rec.creditNoteRef}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {rec.ddSnapshot ? (
                            <span className="num-tabular inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700">
                              <Clock className="h-3 w-3 text-zinc-400" />
                              {formatMoney(rec.ddSnapshot.overchargeMinor, rec.ddSnapshot.currency)}
                            </span>
                          ) : (
                            <span className="text-zinc-400">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <select
                            value={status}
                            aria-label={locale === 'zh' ? '核减状态' : 'Dispute status'}
                            onChange={(e) =>
                              onUpdateStatus?.(rec.id, e.target.value as LedgerDisputeStatus)
                            }
                            className={`cursor-pointer whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold focus:outline-none ${meta.cls}`}
                          >
                            {(['pending', 'disputing', 'recovered', 'settled'] as const).map((opt) => (
                              <option key={opt} value={opt}>
                                {locale === 'zh' ? STATUS_META[opt].zh : STATUS_META[opt].en}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onReopenRecord(rec)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100"
                            >
                              <FolderOpen className="h-3 w-3 text-zinc-500" />
                              {locale === 'zh' ? '载入复盘' : 'Reopen'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteRecord(rec.id)}
                              className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-700"
                              aria-label="Delete record"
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
        </>
      )}

      {cfoReportOpen && (
        <ExecutiveAuditReportModal
          locale={locale}
          analytics={analytics}
          intelligence={spendIntel}
          visualAnalytics={visualAnalytics}
          records={records}
          onClose={() => setCfoReportOpen(false)}
        />
      )}
    </div>
  )
}
