import { useMemo, useState } from 'react'
import { CalendarClock, Check, Copy, Download, ShieldCheck } from 'lucide-react'
import type { AccountingStandardId } from '@/domain/accounting/glVoucherExporter'
import {
  buildOverdueFollowUpDigest,
  computeMonthEndAccrual,
  serializeAccrualGlToCsv,
} from '@/domain/accounting/monthEndAccrual'
import { formatMoney } from '@/domain/primitives/money'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { LedgerRecord } from '@/storage/auditLedger'
import type { Locale } from '../../i18n'

interface MonthEndAccrualPanelProps {
  locale: Locale
  records: LedgerRecord[]
}

export function MonthEndAccrualPanel({ locale, records }: MonthEndAccrualPanelProps) {
  const isZh = locale === 'zh'
  const [period, setPeriod] = useState<string>('all')
  const [standard, setStandard] = useState<AccountingStandardId>(isZh ? 'CAS_CN' : 'IFRS_GAAP')
  const [copied, setCopied] = useState(false)

  const report = useMemo(
    () =>
      computeMonthEndAccrual(records, {
        period,
        standard,
      }),
    [records, period, standard],
  )

  const primarySummary = report.currencySummaries[0] ?? null
  const allBalanced = Object.values(report.isBalancedByCurrency).every(Boolean)

  const handleExportCsv = () => {
    if (report.glLines.length === 0) return
    const csv = serializeAccrualGlToCsv(report, locale)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const safePeriod = report.periodLabel.replace(/[^0-9A-Za-z_-]+/g, '_')
    triggerLocalDownload(blob, `FreightLint-MonthEnd-Accrual-${standard}-${safePeriod}.csv`)
  }

  const handleCopyFollowUp = async () => {
    const text = buildOverdueFollowUpDigest(report, { locale, minAgeDays: 0 })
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

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock className="h-4 w-4 text-zinc-500" />
          <h2 className="text-xs font-semibold text-zinc-950">
            {isZh
              ? '月末运费暂估与异议账龄中心 (Accrual & Aging)'
              : 'Month-End Freight Accrual & Dispute Aging Center'}
          </h2>
          <span className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
            <ShieldCheck className="h-3 w-3" />
            {report.evidenceStamp.shortCode}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Period Filter */}
          <select
            aria-label={isZh ? '暂估会计期间' : 'Accrual Period'}
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="cursor-pointer rounded-md border border-zinc-200 bg-white px-2 py-1 font-mono text-[11px] font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none"
          >
            <option value="all">{isZh ? '全部期间 (ALL)' : 'All Periods'}</option>
            {report.availablePeriods.map((ym) => (
              <option key={ym} value={ym}>
                {ym}
              </option>
            ))}
          </select>

          {/* Accounting Standard Toggle */}
          <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
            {(
              [
                { id: 'CAS_CN', label: isZh ? 'CAS 中国准则' : 'CAS CN' },
                { id: 'IFRS_GAAP', label: 'IFRS / GAAP' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStandard(opt.id)}
                className={`cursor-pointer rounded px-2 py-0.5 font-medium transition ${
                  standard === opt.id
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={report.openShipments.length === 0}
            onClick={() => void handleCopyFollowUp()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-700" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-zinc-400" />
            )}
            {copied
              ? isZh
                ? '已复制催办清单'
                : 'Copied Chase List'
              : isZh
                ? '复制催办清单'
                : 'Copy Follow-Up'}
          </button>

          <button
            type="button"
            disabled={report.glLines.length === 0}
            onClick={handleExportCsv}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            {isZh ? '导出暂估凭证 CSV' : 'Export Accrual GL CSV'}
          </button>
        </div>
      </div>

      {/* KPI & Aging Strip */}
      {report.openShipments.length === 0 ? (
        <div className="px-4 py-5 text-center text-xs text-emerald-700">
          {isZh
            ? '当前会计期间所有归档账单均已核减闭环或结清，无未闭环月末暂估敞口 ✓'
            : 'All archived shipments in this period are settled or closed — zero open month-end accrual exposure ✓'}
        </div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">
                {isZh ? '月末审定暂估基准' : 'Open Accrual Baseline'}
              </div>
              <div className="num-tabular mt-1 text-base font-semibold text-zinc-950">
                {primarySummary
                  ? formatMoney(primarySummary.openAccrualPayableMinor, primarySummary.currency)
                  : '—'}
              </div>
              <div className="mt-0.5 text-[10px] text-zinc-500">
                {report.openShipments.length} {isZh ? '票未闭环' : 'open shpt(s)'}
                {report.currencySummaries.length > 1
                  ? ` · ${report.currencySummaries.map((c) => c.currency).join(' / ')}`
                  : ''}
              </div>
            </div>

            <div className="rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">
                {isZh ? '争议待核减敞口 (或有核减)' : 'Disputed Reserve (In Negotiation)'}
              </div>
              <div
                className={`num-tabular mt-1 text-base font-semibold ${
                  (primarySummary?.openDisputedReserveMinor ?? 0) > 0
                    ? 'text-red-700'
                    : 'text-zinc-900'
                }`}
              >
                {primarySummary
                  ? formatMoney(primarySummary.openDisputedReserveMinor, primarySummary.currency)
                  : '—'}
              </div>
              <div className="mt-0.5 text-[10px] text-zinc-500">
                {isZh ? '待货代签发 Credit Note 核销' : 'Pending forwarder Credit Notes'}
              </div>
            </div>

            <div className="rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">
                {isZh ? '未闭环异议账龄分布' : 'Open Dispute Aging Buckets'}
              </div>
              <div className="num-tabular mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-800">
                  0–7d: {report.agingCounts['0_7d']}
                </span>
                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-amber-800">
                  8–30d: {report.agingCounts['8_30d']}
                </span>
                <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-red-700">
                  &gt;30d: {report.agingCounts.over_30d}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-zinc-500">
                {report.overdueCount > 0
                  ? isZh
                    ? `${report.overdueCount} 票超 7 天建议催办`
                    : `${report.overdueCount} aged >7d — follow up`
                  : isZh
                    ? '全部处于 7 日正常核对窗口内'
                    : 'All within 7-day normal window'}
              </div>
            </div>

            <div className="rounded-md border border-zinc-200 bg-zinc-50/70 px-3 py-2.5">
              <div className="text-[11px] text-zinc-500">
                {isZh ? '暂估总账凭证分录' : 'Accrual GL Journal Lines'}
              </div>
              <div className="num-tabular mt-1 text-base font-semibold text-zinc-950">
                {report.glLines.length} {isZh ? '条分录' : 'lines'}
              </div>
              <div className="mt-0.5 text-[10px] font-medium text-emerald-700">
                {allBalanced
                  ? isZh
                    ? `借贷严格平衡 ✓ (${standard})`
                    : `DR = CR Balanced ✓ (${standard})`
                  : 'Check balance'}
              </div>
            </div>
          </div>

          {/* Forwarder Open Accrual Breakdown Table */}
          <div className="overflow-x-auto rounded-md border border-zinc-200">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 bg-zinc-50/80 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                  <th className="px-3 py-2">{isZh ? '货代 / 承运往来' : 'Forwarder'}</th>
                  <th className="px-3 py-2">{isZh ? '币种' : 'CCY'}</th>
                  <th className="px-3 py-2 text-right">{isZh ? '未闭环票数' : 'Open Shpts'}</th>
                  <th className="px-3 py-2 text-right">{isZh ? '最长账龄' : 'Max Age'}</th>
                  <th className="px-3 py-2 text-right">{isZh ? '原账单合计' : 'Open Billed'}</th>
                  <th className="px-3 py-2 text-right">{isZh ? '争议待核减' : 'Disputed Reserve'}</th>
                  <th className="px-3 py-2 text-right">{isZh ? '审定暂估应付' : 'Accrual Payable'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {report.forwarderBuckets.map((b) => (
                  <tr key={`${b.forwarderName}-${b.currency}`} className="hover:bg-zinc-50/60">
                    <td className="px-3 py-2 font-medium text-zinc-900">
                      <div>{b.forwarderName}</div>
                      <div className="font-mono text-[10px] text-zinc-400">
                        {b.shipmentRefs.slice(0, 3).join(', ')}
                        {b.shipmentRefs.length > 3 ? ` +${b.shipmentRefs.length - 3}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-zinc-600">{b.currency}</td>
                    <td className="num-tabular px-3 py-2 text-right text-zinc-700">{b.openCount}</td>
                    <td className="num-tabular px-3 py-2 text-right">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          b.maxAgeDays > 30
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : b.maxAgeDays > 7
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                        }`}
                      >
                        {b.maxAgeDays}d
                      </span>
                    </td>
                    <td className="num-tabular px-3 py-2 text-right text-zinc-600">
                      {formatMoney(b.openBilledMinor, b.currency)}
                    </td>
                    <td className="num-tabular px-3 py-2 text-right font-medium text-red-700">
                      {b.openDisputedReserveMinor > 0
                        ? `−${formatMoney(b.openDisputedReserveMinor, b.currency)}`
                        : '—'}
                    </td>
                    <td className="num-tabular px-3 py-2 text-right font-semibold text-zinc-950">
                      {formatMoney(b.openAccrualPayableMinor, b.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
