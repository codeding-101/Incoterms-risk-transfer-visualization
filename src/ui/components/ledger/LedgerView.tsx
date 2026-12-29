import { Suspense, lazy, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Database,
  Download,
  FileSpreadsheet,
  Printer,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  computeLedgerAnalytics,
  parseLedgerBackup,
  serializeLedgerBackup,
  type LedgerDisputeStatus,
  type LedgerRecord,
} from '@/storage/auditLedger'
import { formatMoney } from '@/domain/primitives/money'
import { computeLedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { computeSpendIntelligence } from '@/domain/analytics/spendIntelligence'
import { buildLedgerManagementWorkbook } from '@/exporters/ledgerAnalyticsExport'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../../i18n'
import { LedgerAnalyticsCharts } from './LedgerAnalyticsCharts'
import { LedgerRecordTable } from './LedgerRecordTable'
import { LedgerScorecardSection } from './LedgerScorecardSection'
import { MonthEndAccrualPanel } from './MonthEndAccrualPanel'

const ExecutiveAuditReportModal = lazy(() =>
  import('./ExecutiveAuditReportModal').then((m) => ({ default: m.ExecutiveAuditReportModal })),
)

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
  const [cfoReportOpen, setCfoReportOpen] = useState(false)

  const analytics = useMemo(() => computeLedgerAnalytics(records), [records])
  const spendIntel = useMemo(
    () => computeSpendIntelligence(records, analytics.forwarderStats),
    [records, analytics.forwarderStats],
  )
  const visualAnalytics = useMemo(() => computeLedgerVisualAnalytics(records), [records])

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

          <LedgerScorecardSection locale={locale} analytics={analytics} spendIntel={spendIntel} />
          <LedgerAnalyticsCharts locale={locale} analytics={visualAnalytics} />
          <MonthEndAccrualPanel locale={locale} records={records} />
          <LedgerRecordTable
            locale={locale}
            records={records}
            onReopenRecord={onReopenRecord}
            onUpdateStatus={onUpdateStatus}
            onUpdateSettlement={onUpdateSettlement}
            onDeleteRecord={onDeleteRecord}
          />
        </>
      )}

      {cfoReportOpen && (
        <Suspense fallback={null}>
          <ExecutiveAuditReportModal
            locale={locale}
            analytics={analytics}
            intelligence={spendIntel}
            visualAnalytics={visualAnalytics}
            records={records}
            onClose={() => setCfoReportOpen(false)}
          />
        </Suspense>
      )}
    </div>
  )
}
