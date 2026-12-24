import { CalendarDays, Scale, ShieldAlert, TrendingDown } from 'lucide-react'
import type { DDCalculationResult } from '@/domain/dd/ddCalculator'
import { formatMoney } from '@/domain/primitives/money'
import type { Locale } from '../../i18n'

interface DDKpiStripProps {
  locale: Locale
  result: DDCalculationResult
}

export function DDKpiStrip({ locale, result }: DDKpiStripProps) {
  const ccy = result.currency
  const billed = result.billedTotalMinor
  const overcharge = result.overchargeVsBilledMinor
  const hasOvercharge = overcharge !== undefined && overcharge > 0
  const savingPct =
    billed !== undefined && billed > 0 && overcharge !== undefined && overcharge > 0
      ? ((overcharge / billed) * 100).toFixed(1)
      : null

  const totalFree =
    result.mode === 'combined'
      ? (result.combinedSummary?.freeDaysUsed ?? 0)
      : (result.demurrageSummary?.freeDaysUsed ?? 0) + (result.detentionSummary?.freeDaysUsed ?? 0)

  const totalSkipped =
    result.mode === 'combined'
      ? (result.combinedSummary?.skippedWeekendHolidayDays ?? 0)
      : (result.demurrageSummary?.skippedWeekendHolidayDays ?? 0) +
        (result.detentionSummary?.skippedWeekendHolidayDays ?? 0)

  const totalDisputed =
    result.mode === 'combined'
      ? (result.combinedSummary?.disputedExcusedDays ?? 0)
      : (result.demurrageSummary?.disputedExcusedDays ?? 0) +
        (result.detentionSummary?.disputedExcusedDays ?? 0)

  const totalBillable =
    result.mode === 'combined'
      ? (result.combinedSummary?.chargeableDays ?? 0)
      : (result.demurrageSummary?.chargeableDays ?? 0) +
        (result.detentionSummary?.chargeableDays ?? 0)

  return (
    <section
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
      aria-label="D&D Audit KPI Summary"
    >
      {/* 1. Carrier Billed vs Strict Tariff */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-slate-500">
            {locale === 'zh' ? '账单实收 D&D 总额' : 'Carrier Billed D&D'}
          </p>
          <Scale className="h-3.5 w-3.5 text-slate-400" />
        </div>
        <p className="num-tabular mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
          {billed !== undefined ? formatMoney(billed, ccy) : '—'}
        </p>
        <p className="num-tabular mt-1 text-xs text-slate-500">
          {locale === 'zh' ? '船东纯规则应缴：' : 'Strict tariff total: '}
          <span className="font-semibold text-slate-700">
            {formatMoney(result.strictTotalMinor, ccy)}
          </span>
        </p>
      </div>

      {/* 2. Recoverable Overcharge */}
      <div
        className={`rounded-xl border p-4 shadow-2xs ${
          hasOvercharge
            ? 'border-rose-200 bg-rose-50/75'
            : 'border-emerald-200 bg-emerald-50/60'
        }`}
      >
        <div className="flex items-center justify-between">
          <p
            className={`text-xs font-semibold ${
              hasOvercharge ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {locale === 'zh' ? '预计可核减 / 追回 D&D' : 'Recoverable Overcharge'}
          </p>
          {savingPct && (
            <span className="num-tabular inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
              <TrendingDown className="h-3 w-3" />−{savingPct}%
            </span>
          )}
        </div>
        <p
          className={`num-tabular mt-1.5 text-2xl font-bold tracking-tight ${
            hasOvercharge ? 'text-rose-700' : 'text-emerald-700'
          }`}
        >
          {overcharge !== undefined
            ? formatMoney(Math.max(0, overcharge), ccy)
            : formatMoney(result.disputeSavingsMinor, ccy)}
        </p>
        <p className="num-tabular mt-1 text-xs text-slate-600">
          {locale === 'zh' ? '其中抗辩免责日减免：' : 'From excused dispute days: '}
          <span className="font-semibold text-sky-700">
            {formatMoney(result.disputeSavingsMinor, ccy)}
          </span>
        </p>
      </div>

      {/* 3. Audited Payable After Disputes */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold text-teal-800">
            {locale === 'zh' ? '剔除抗辩日后建议应付' : 'Audited Payable (After Disputes)'}
          </p>
          <ShieldAlert className="h-3.5 w-3.5 text-teal-600" />
        </div>
        <p className="num-tabular mt-1.5 text-2xl font-bold tracking-tight text-teal-900">
          {formatMoney(result.auditedTotalMinor, ccy)}
        </p>
        <p className="num-tabular mt-1 text-xs text-teal-800/80">
          {result.mode === 'separate' && result.demurrageSummary && result.detentionSummary
            ? `Dem ${formatMoney(result.demurrageSummary.totalMinor, ccy)} + Det ${formatMoney(result.detentionSummary.totalMinor, ccy)}`
            : `${result.containerCount} ${locale === 'zh' ? '柜合并计费' : 'container(s) combined'}`}
        </p>
      </div>

      {/* 4. Day Distribution Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-slate-500">
            {locale === 'zh' ? '逐日天数拆解' : 'Day Breakdown'}
          </p>
          <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
        </div>
        <div className="num-tabular mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
          <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800">
            {locale === 'zh' ? `免箱 ${totalFree}天` : `${totalFree} Free`}
          </span>
          <span className="rounded bg-teal-50 px-2 py-0.5 text-teal-800">
            {locale === 'zh' ? `顺延 ${totalSkipped}天` : `${totalSkipped} Skip`}
          </span>
          <span className="rounded bg-sky-100 px-2 py-0.5 text-sky-800">
            {locale === 'zh' ? `抗辩 ${totalDisputed}天` : `${totalDisputed} Disputed`}
          </span>
          <span className="rounded bg-rose-100 px-2 py-0.5 text-rose-800">
            {locale === 'zh' ? `计费 ${totalBillable}天` : `${totalBillable} Billable`}
          </span>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          {locale === 'zh'
            ? '点击下方日历任意天可即时切换抗辩免责'
            : 'Click any day tile below to toggle dispute exclusion'}
        </p>
      </div>
    </section>
  )
}
