import { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Award,
  BarChart3,
  Clock,
  Database,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react'
import {
  computeLedgerAnalytics,
  getEffectiveDisputeStatus,
  parseLedgerBackup,
  serializeLedgerBackup,
  type ForwarderGrade,
  type LedgerDisputeStatus,
  type LedgerRecord,
} from '@/storage/auditLedger'
import { formatMoney } from '@/domain/primitives/money'
import { buildLedgerManagementWorkbook } from '@/exporters/ledgerAnalyticsExport'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { CATEGORY_LABELS, type Locale } from '../../i18n'

function getGradeBadgeClass(grade: ForwarderGrade): string {
  if (grade === 'A+' || grade === 'A') return 'bg-emerald-100 text-emerald-800 border-emerald-200'
  if (grade === 'B') return 'bg-sky-100 text-sky-800 border-sky-200'
  if (grade === 'C') return 'bg-amber-100 text-amber-800 border-amber-200'
  return 'bg-rose-100 text-rose-800 border-rose-200'
}

const STATUS_META: Record<
  LedgerDisputeStatus,
  { zh: string; en: string; cls: string }
> = {
  pending: {
    zh: '待发异议',
    en: 'Pending',
    cls: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  disputing: {
    zh: '交涉核减中',
    en: 'Disputing',
    cls: 'border-amber-200 bg-amber-50 text-amber-900',
  },
  recovered: {
    zh: '已追回核减',
    en: 'Recovered',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  settled: {
    zh: '已对账结清',
    en: 'Settled',
    cls: 'border-teal-200 bg-teal-50 text-teal-800',
  },
}

interface LedgerViewProps {
  locale: Locale
  records: LedgerRecord[]
  onReopenRecord: (record: LedgerRecord) => void
  onUpdateStatus?: (id: string, status: LedgerDisputeStatus) => void
  onDeleteRecord: (id: string) => void
  onClearAll: () => void
  onRestoreBackup: (records: LedgerRecord[], mode: 'merge' | 'replace') => Promise<void>
}

export function LedgerView({
  locale,
  records,
  onReopenRecord,
  onUpdateStatus,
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

  const analytics = useMemo(() => computeLedgerAnalytics(records), [records])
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
            ? `已成功合并导入 ${parsed.length} 条历史台账记录。`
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

  return (
    <div className="space-y-4">
      {/* Header + Backup Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">
              {locale === 'zh'
                ? '本地历史审计台账与货代风控看板 (IndexedDB)'
                : 'Local Audit Ledger & Forwarder Analytics (IndexedDB)'}
            </h1>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              {locale === 'zh'
                ? '数据永久保存在当前浏览器 IndexedDB，刷新不丢失；建议定期导出 JSON 备份跨设备迁移。'
                : 'Persisted locally in your browser IndexedDB. Export JSON backups anytime to migrate across devices.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5 text-slate-500" />
            {locale === 'zh' ? '导入 JSON 恢复' : 'Restore JSON'}
          </button>
          <button
            type="button"
            disabled={records.length === 0 || exportingXlsx}
            onClick={() => void handleExportManagementXlsx()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-teal-400" />
            {locale === 'zh' ? '导出货代评分报表 (.xlsx)' : 'Export Scorecard .xlsx'}
          </button>
          <button
            type="button"
            disabled={records.length === 0}
            onClick={handleExportBackup}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {locale === 'zh' ? '导出全量备份 JSON' : 'Backup JSON'}
          </button>
          {records.length > 0 &&
            (confirmClear ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs">
                <span className="font-semibold text-rose-800">
                  {locale === 'zh' ? '确认清空？' : 'Clear all?'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll()
                    setConfirmClear(false)
                  }}
                  className="cursor-pointer rounded bg-rose-600 px-2 py-0.5 font-bold text-white hover:bg-rose-700"
                >
                  {locale === 'zh' ? '确定' : 'Yes'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="cursor-pointer rounded bg-white px-2 py-0.5 font-medium text-slate-600"
                >
                  {locale === 'zh' ? '取消' : 'No'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {locale === 'zh' ? '清空' : 'Clear'}
              </button>
            ))}
        </div>
      </section>

      {backupMsg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            backupMsg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{backupMsg.text}</span>
        </div>
      )}

      {records.length === 0 ? (
        <section className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <Database className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-sm font-bold text-slate-900">
            {locale === 'zh' ? '本地审计台账暂无记录' : 'Your Local Audit Ledger is Empty'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
            {locale === 'zh'
              ? '在「账单审计台」或「D&D 核查台」核完一票账单后，点击顶部「存入台账」即可归档。随着记录积累，这里会自动统计每家货代的历史多收率与高频踩坑科目。'
              : 'Click "Save to Ledger" in the top bar after auditing any invoice. FreightLint will automatically track cumulative savings, forwarder overcharge rates, and recurring discrepancy types.'}
          </p>
        </section>
      ) : (
        <>
          {/* Multi-Currency Safe Cumulative Savings Strip */}
          <section
            className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${
              analytics.savingsByCurrency.length + 1 === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'
            }`}
          >
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <p className="text-xs font-medium text-slate-500">
                {locale === 'zh' ? '累计归档审计票数' : 'Total Saved Audits'}
              </p>
              <p className="num-tabular mt-1.5 text-2xl font-bold text-slate-900">
                {analytics.totalAudits}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {locale === 'zh'
                  ? `涉及 ${analytics.forwarderStats.length} 组货代/币种档案`
                  : `Across ${analytics.forwarderStats.length} forwarder profiles`}
              </p>
            </div>

            {analytics.savingsByCurrency.map((item) => (
              <div
                key={item.currency}
                className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-2xs"
              >
                <p className="text-xs font-semibold text-emerald-800">
                  {locale === 'zh'
                    ? `累计发现可核减 (${item.currency})`
                    : `Cumulative Savings (${item.currency})`}
                </p>
                <p className="num-tabular mt-1.5 text-2xl font-bold text-emerald-900">
                  {formatMoney(item.totalHardSavedMinor + item.totalDDSavedMinor, item.currency)}
                </p>
                <p className="num-tabular mt-1 text-xs text-emerald-800/80">
                  {locale === 'zh' ? '账单核减 ' : 'Bills '}
                  {formatMoney(item.totalHardSavedMinor, item.currency)}
                  {item.totalDDSavedMinor > 0
                    ? ` + D&D ${formatMoney(item.totalDDSavedMinor, item.currency)}`
                    : ''}
                  {item.realizedSavedMinor > 0
                    ? ` · ${locale === 'zh' ? '已落袋 ' : 'Realized '}${formatMoney(item.realizedSavedMinor, item.currency)}`
                    : ''}
                </p>
              </div>
            ))}
          </section>

          {/* Analytics Row: Forwarder Integrity Scorecard + Discrepancy Category & Monthly Trend */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:col-span-7">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Award className="h-4 w-4 text-teal-600" />
                  {locale === 'zh'
                    ? '货代诚信评分卡（0–100 评级 · 按币种分列）'
                    : 'Forwarder Integrity Scorecard (0–100 Grade · by Currency)'}
                </h2>
                <span className="text-[11px] text-slate-400">
                  {locale === 'zh' ? '综合多收率、零异常率与异常密度' : 'Weighted by overbill %, clean rate & errors'}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2 font-semibold">{locale === 'zh' ? '货代 / 高频踩坑项' : 'Forwarder / Top Traps'}</th>
                      <th className="px-2.5 py-2 text-center font-semibold">{locale === 'zh' ? '诚信评级' : 'Grade'}</th>
                      <th className="px-2.5 py-2 text-right font-semibold">{locale === 'zh' ? '票数/正常率' : 'Audits / Clean'}</th>
                      <th className="px-2.5 py-2 text-right font-semibold">{locale === 'zh' ? '累计抓出多收' : 'Caught Savings'}</th>
                      <th className="px-4 py-2 text-right font-semibold">{locale === 'zh' ? '多收率' : 'Overbill %'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.forwarderStats.map((stat) => (
                      <tr key={`${stat.forwarderName}-${stat.currency}`} className="bg-white">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{stat.forwarderName}</div>
                          {stat.topCategories.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {stat.topCategories.map((cat) => (
                                <span
                                  key={cat}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                                >
                                  {CATEGORY_LABELS[locale][cat]}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`num-tabular inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${getGradeBadgeClass(stat.grade)}`}
                          >
                            {stat.grade} · {stat.integrityScore}
                          </span>
                        </td>
                        <td className="num-tabular px-2.5 py-2.5 text-right whitespace-nowrap text-slate-600">
                          {stat.auditCount}
                          <span className="ml-1 text-[10px] text-slate-400">
                            ({stat.cleanRatePct}%)
                          </span>
                        </td>
                        <td className="num-tabular px-2.5 py-2.5 text-right whitespace-nowrap">
                          <div className="font-bold text-rose-700">
                            {formatMoney(stat.totalSavedMinor, stat.currency)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            / {formatMoney(stat.totalBilledMinor, stat.currency)}
                          </div>
                        </td>
                        <td className="num-tabular px-4 py-2.5 text-right whitespace-nowrap">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              stat.overchargeRatePct >= 20
                                ? 'bg-rose-100 text-rose-800'
                                : stat.overchargeRatePct > 0
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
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

            <div className="flex flex-col gap-4 lg:col-span-5">
              {/* Recurring Discrepancy Categories */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
                  <BarChart3 className="h-4 w-4 text-teal-600" />
                  <h2 className="text-xs font-bold text-slate-900">
                    {locale === 'zh' ? '高频踩坑科目分布' : 'Recurring Discrepancy Categories'}
                  </h2>
                </div>

                {analytics.categoryBreakdown.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    {locale === 'zh' ? '暂无异常分布数据' : 'No discrepancy categories recorded'}
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {analytics.categoryBreakdown.slice(0, 6).map(({ category, count }) => {
                      const widthPct = Math.max(8, Math.round((count / maxCategoryCount) * 100))
                      return (
                        <div key={category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700">
                              {CATEGORY_LABELS[locale][category]}
                            </span>
                            <span className="num-tabular font-bold text-slate-900">
                              {count} {locale === 'zh' ? '次' : 'hits'}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-teal-600 transition-all"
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
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
                    <TrendingUp className="h-4 w-4 text-emerald-600" />
                    <h2 className="text-xs font-bold text-slate-900">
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
                            <span className="font-mono font-semibold text-slate-700">
                              {pt.month} · {pt.currency} ({pt.auditCount}
                              {locale === 'zh' ? '票' : ''})
                            </span>
                            <span className="font-bold text-emerald-700">
                              {locale === 'zh' ? '省 ' : 'Saved '}
                              {formatMoney(pt.savedMinor, pt.currency)} ({ratio}%)
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all"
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

          {/* Saved Audits List */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 px-4 py-3">
              <h2 className="text-xs font-bold text-slate-900">
                {locale === 'zh'
                  ? `历史归档明细 (${filteredRecords.length} / ${records.length})`
                  : `Saved Audit Records (${filteredRecords.length} / ${records.length})`}
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      locale === 'zh' ? '搜索单号 / 货代 / 术语...' : 'Search Ref / Forwarder...'
                    }
                    className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2.5 text-xs text-slate-800 focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {(['all', 'disputing', 'recovered', 'settled'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                        statusFilter === st
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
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
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead className="bg-slate-50 text-[11px] text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">{locale === 'zh' ? '归档时间' : 'Saved At'}</th>
                    <th className="px-3 py-2.5 font-semibold">{locale === 'zh' ? '单号 / 货代 / 条款' : 'Ref / Forwarder / Term'}</th>
                    <th className="px-3 py-2.5 text-right font-semibold">{locale === 'zh' ? '账单总额' : 'Invoiced'}</th>
                    <th className="px-3 py-2.5 text-right font-semibold">{locale === 'zh' ? '可核减额' : 'Disputed'}</th>
                    <th className="px-3 py-2.5 font-semibold">{locale === 'zh' ? '关联 D&D' : 'D&D'}</th>
                    <th className="px-3 py-2.5 font-semibold">{locale === 'zh' ? '核减闭环状态' : 'Status'}</th>
                    <th className="px-4 py-2.5 text-right font-semibold">{locale === 'zh' ? '操作' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRecords.map((rec) => {
                    const status = getEffectiveDisputeStatus(rec)
                    const meta = STATUS_META[status]
                    return (
                    <tr key={rec.id} className="bg-white hover:bg-slate-50/70">
                      <td className="num-tabular whitespace-nowrap px-4 py-3 text-slate-500">
                        {rec.savedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-900">{rec.shipmentRef}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {rec.forwarderName} ·{' '}
                          <span className="font-semibold text-slate-700">{rec.incoterm}</span>
                        </div>
                      </td>
                      <td className="num-tabular whitespace-nowrap px-3 py-3 text-right font-medium text-slate-800">
                        {formatMoney(rec.totalBilledMinor, rec.settlementCurrency)}
                      </td>
                      <td className="num-tabular whitespace-nowrap px-3 py-3 text-right font-bold text-rose-700">
                        {formatMoney(rec.totalHardDisputedMinor, rec.settlementCurrency)}
                      </td>
                      <td className="px-3 py-3">
                        {rec.ddSnapshot ? (
                          <span className="num-tabular inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                            <Clock className="h-3 w-3" />
                            {formatMoney(rec.ddSnapshot.overchargeMinor, rec.ddSnapshot.currency)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <select
                          value={status}
                          aria-label={locale === 'zh' ? '核减状态' : 'Dispute status'}
                          onChange={(e) =>
                            onUpdateStatus?.(rec.id, e.target.value as LedgerDisputeStatus)
                          }
                          className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-bold focus:outline-none ${meta.cls}`}
                        >
                          {(['pending', 'disputing', 'recovered', 'settled'] as const).map((opt) => (
                            <option key={opt} value={opt}>
                              {locale === 'zh' ? STATUS_META[opt].zh : STATUS_META[opt].en}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onReopenRecord(rec)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            <FolderOpen className="h-3 w-3" />
                            {locale === 'zh' ? '载入复盘' : 'Reopen'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRecord(rec.id)}
                            className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="Delete record"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )})}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
