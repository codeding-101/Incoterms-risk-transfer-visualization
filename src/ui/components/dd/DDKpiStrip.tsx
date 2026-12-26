import { CalendarDays, Scale, ShieldAlert } from 'lucide-react'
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
      className="grid grid-cols-1 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
      aria-label="D&D Audit KPI Summary"
    >
      {/* 1. Carrier Billed vs Strict Tariff */}
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '账单实收 D&D 总额' : 'Carrier Billed D&D'}
          </p>
          <Scale className="h-3.5 w-3.5 text-zinc-400" />
        </div>
        <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
          {billed !== undefined ? formatMoney(billed, ccy) : '—'}
        </p>
        <p className="num-tabular mt-1 text-[11px] text-zinc-400">
          {locale === 'zh' ? '按规则复算应缴：' : 'Strict tariff total: '}
          <span className="font-medium text-zinc-700">
            {formatMoney(result.strictTotalMinor, ccy)}
          </span>
        </p>
      </div>

      {/* 2. Recoverable Overcharge */}
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '可核减 / 追回 D&D' : 'Recoverable Overcharge'}
          </p>
          {savingPct && (
            <span className="num-tabular rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
              −{savingPct}%
            </span>
          )}
        </div>
        <p
          className={`num-tabular mt-1.5 text-[22px] font-semibold tracking-tight ${
            hasOvercharge ? 'text-red-700' : 'text-zinc-950'
          }`}
        >
          {overcharge !== undefined
            ? formatMoney(Math.max(0, overcharge), ccy)
            : formatMoney(result.disputeSavingsMinor, ccy)}
        </p>
        <p className="num-tabular mt-1 text-[11px] text-zinc-400">
          {locale === 'zh' ? '其中抗辩免责日减免：' : 'From excused dispute days: '}
          <span className="font-medium text-zinc-700">
            {formatMoney(result.disputeSavingsMinor, ccy)}
          </span>
        </p>
      </div>

      {/* 3. Audited Payable After Disputes */}
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '审定应付总额（剔除抗辩日）' : 'Audited Payable (After Disputes)'}
          </p>
          <ShieldAlert className="h-3.5 w-3.5 text-zinc-400" />
        </div>
        <p className="num-tabular mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-950">
          {formatMoney(result.auditedTotalMinor, ccy)}
        </p>
        <p className="num-tabular mt-1 text-[11px] text-zinc-400">
          {result.mode === 'separate' && result.demurrageSummary && result.detentionSummary
            ? `Dem ${formatMoney(result.demurrageSummary.totalMinor, ccy)} + Det ${formatMoney(result.detentionSummary.totalMinor, ccy)}`
            : `${result.containerCount} ${locale === 'zh' ? '柜合并计费' : 'container(s) combined'}`}
        </p>
      </div>

      {/* 4. Day Distribution Breakdown */}
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '逐日天数拆解' : 'Day Breakdown'}
          </p>
          <CalendarDays className="h-3.5 w-3.5 text-zinc-400" />
        </div>
        <div className="num-tabular mt-2 flex flex-wrap gap-1 text-[11px] font-medium">
          <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-zinc-700">
            {locale === 'zh' ? `免箱 ${totalFree}天` : `${totalFree} Free`}
          </span>
          <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-zinc-600">
            {locale === 'zh' ? `顺延 ${totalSkipped}天` : `${totalSkipped} Skip`}
          </span>
          <span className="rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 text-zinc-900">
            {locale === 'zh' ? `抗辩 ${totalDisputed}天` : `${totalDisputed} Disputed`}
          </span>
          <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-semibold text-red-700">
            {locale === 'zh' ? `计费 ${totalBillable}天` : `${totalBillable} Billable`}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-zinc-400">
          {locale === 'zh'
            ? '点击下方日历任意天可即时切换抗辩免责'
            : 'Click any day tile below to toggle dispute exclusion'}
        </p>
      </div>
    </section>
  )
}
