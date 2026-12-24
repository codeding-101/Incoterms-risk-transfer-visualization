import { useState } from 'react'
import { CalendarX2, Check, Info, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import type {
  DDCalculationResult,
  DDDayRecord,
  DDPhaseSummary,
  DisputedDayEntry,
  DisputeReasonCode,
} from '@/domain/dd/ddCalculator'
import { DISPUTE_REASONS, getDisputeReasonMeta } from '@/domain/dd/ddTemplates'
import { formatMoney } from '@/domain/primitives/money'
import type { CurrencyCode } from '@/rules/types'
import type { Locale } from '../../i18n'

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六']
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

interface DDTimelineGridProps {
  locale: Locale
  result: DDCalculationResult
  disputedDays: DisputedDayEntry[]
  onToggleDisputedDay: (date: string, reason: DisputeReasonCode) => void
  onUpdateDisputedDay: (date: string, patch: Partial<DisputedDayEntry>) => void
  onClearDisputes: () => void
}

function DayTile({
  day,
  currency,
  locale,
  onClick,
}: {
  day: DDDayRecord
  currency: CurrencyCode
  locale: Locale
  onClick: () => void
}) {
  const shortDate = day.date.slice(5) // MM-DD
  const weekday = locale === 'zh' ? `周${WEEKDAYS_ZH[day.dayOfWeek]}` : WEEKDAYS_EN[day.dayOfWeek]

  let cardClasses = 'border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-400'
  let statusBadge = ''
  let badgeClasses = 'bg-slate-200 text-slate-600'

  switch (day.status) {
    case 'unavailable_pre_clock':
      cardClasses = 'border-dashed border-indigo-300 bg-indigo-50/70 text-indigo-900'
      statusBadge = locale === 'zh' ? '未放行' : 'Unavail'
      badgeClasses = 'bg-indigo-100 text-indigo-800'
      break
    case 'pre_clock':
      cardClasses = 'border-slate-200 bg-slate-100/70 text-slate-500'
      statusBadge = locale === 'zh' ? '起算日' : 'Anchor'
      badgeClasses = 'bg-slate-200 text-slate-600'
      break
    case 'free_time':
      cardClasses = 'border-emerald-200 bg-emerald-50/80 text-emerald-950 hover:border-sky-400'
      statusBadge = locale === 'zh' ? `免箱 F${day.freeDayNumber}` : `Free F${day.freeDayNumber}`
      badgeClasses = 'bg-emerald-200/80 text-emerald-900'
      break
    case 'free_weekend_holiday':
    case 'non_billable_holiday':
      cardClasses = 'border-teal-200 bg-teal-50/60 text-teal-900 hover:border-sky-400'
      statusBadge = day.isHoliday
        ? locale === 'zh'
          ? '假日顺延'
          : 'Holiday'
        : locale === 'zh'
          ? '周末顺延'
          : 'Weekend'
      badgeClasses = 'bg-teal-100 text-teal-800'
      break
    case 'disputed_excused': {
      const reasonMeta = day.disputeReason ? getDisputeReasonMeta(day.disputeReason) : null
      cardClasses = 'border-2 border-sky-500 bg-sky-50 text-sky-950 shadow-xs hover:bg-sky-100/80'
      statusBadge = reasonMeta
        ? locale === 'zh'
          ? `★ ${reasonMeta.shortZh}`
          : `★ ${reasonMeta.shortEn}`
        : locale === 'zh'
          ? '★ 抗辩免责'
          : '★ Excused'
      badgeClasses = 'bg-sky-600 text-white'
      break
    }
    case 'billable': {
      const tier = day.tierIndex ?? 1
      if (tier === 1) {
        cardClasses = 'border-amber-300 bg-amber-50 text-amber-950 hover:border-sky-500'
        badgeClasses = 'bg-amber-200 text-amber-900'
      } else if (tier === 2) {
        cardClasses = 'border-orange-300 bg-orange-50 text-orange-950 hover:border-sky-500'
        badgeClasses = 'bg-orange-200 text-orange-900'
      } else {
        cardClasses = 'border-rose-300 bg-rose-50 text-rose-950 hover:border-sky-500'
        badgeClasses = 'bg-rose-200 text-rose-900'
      }
      statusBadge = `T${tier} · D${day.chargeableDayNumber}`
      break
    }
  }

  const interactive = day.status !== 'pre_clock' && day.status !== 'unavailable_pre_clock'

  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={onClick}
      title={
        interactive
          ? locale === 'zh'
            ? `${day.date} (${weekday}) — 点击切换为抗辩免责日`
            : `${day.date} (${weekday}) — click to toggle excusable dispute day`
          : `${day.date} (${weekday})`
      }
      className={`flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${cardClasses} ${
        interactive ? 'cursor-pointer' : 'cursor-default opacity-80'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="num-tabular text-xs font-bold">{shortDate}</span>
        <span
          className={`text-[10px] font-medium ${
            day.isHoliday ? 'font-bold text-teal-700' : day.isWeekend ? 'opacity-70' : 'opacity-60'
          }`}
        >
          {weekday}
        </span>
      </div>

      <div className="mt-2">
        <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${badgeClasses}`}>
          {statusBadge}
        </span>
      </div>

      <div className="num-tabular mt-2 text-right text-xs font-bold">
        {day.dailyTotalMinor > 0 ? formatMoney(day.dailyTotalMinor, currency, true) : '0'}
      </div>
    </button>
  )
}

function PhaseTimelineSection({
  title,
  summary,
  days,
  currency,
  locale,
  onToggleDate,
}: {
  title: string
  summary: DDPhaseSummary
  days: DDDayRecord[]
  currency: CurrencyCode
  locale: Locale
  onToggleDate: (date: string) => void
}) {
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="num-tabular mt-0.5 text-[11px] text-slate-500">
            {summary.startDate} → {summary.endDate} ({summary.totalSpanDays}{' '}
            {locale === 'zh' ? '天跨度' : 'days span'} ·{' '}
            {locale === 'zh'
              ? `免箱 ${summary.freeDaysUsed}/${summary.freeDaysAllowance} · 假日顺延 ${summary.skippedWeekendHolidayDays} · 抗辩 ${summary.disputedExcusedDays} · 计费 ${summary.chargeableDays}`
              : `Free ${summary.freeDaysUsed}/${summary.freeDaysAllowance} · Skip ${summary.skippedWeekendHolidayDays} · Disputed ${summary.disputedExcusedDays} · Billable ${summary.chargeableDays}`}
            )
          </p>
        </div>

        <span className="num-tabular rounded-lg bg-slate-900 px-3 py-1 text-xs font-bold text-white">
          {formatMoney(summary.totalMinor, currency)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7">
        {days.map((day) => (
          <DayTile
            key={`${day.phase}-${day.date}`}
            day={day}
            currency={currency}
            locale={locale}
            onClick={() => onToggleDate(day.date)}
          />
        ))}
      </div>
    </div>
  )
}

export function DDTimelineGrid({
  locale,
  result,
  disputedDays,
  onToggleDisputedDay,
  onUpdateDisputedDay,
  onClearDisputes,
}: DDTimelineGridProps) {
  const [activeReason, setActiveReason] = useState<DisputeReasonCode>('no_appointment_slot')

  const demurrageDays = result.days.filter((d) => d.phase === 'demurrage')
  const detentionDays = result.days.filter((d) => d.phase === 'detention')
  const combinedDays = result.days.filter((d) => d.phase === 'combined')

  return (
    <section className="space-y-4">
      {/* Interactive Brush Bar + Color Legend */}
      <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-950">
              <ShieldCheck className="h-4 w-4 text-sky-600" />
              {locale === 'zh'
                ? '抗辩画笔（点选下方任意日期即可标为免责日）：'
                : 'Dispute Brush (click any day below to excuse it):'}
            </span>
            <select
              value={activeReason}
              onChange={(e) => setActiveReason(e.target.value as DisputeReasonCode)}
              className="rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-950 focus:border-sky-600 focus:outline-none"
            >
              {DISPUTE_REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {locale === 'zh' ? r.labelZh : r.labelEn}
                </option>
              ))}
            </select>
          </div>

          {disputedDays.length > 0 && (
            <button
              type="button"
              onClick={onClearDisputes}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {locale === 'zh'
                ? `清空抗辩日 (${disputedDays.length})`
                : `Clear Disputed (${disputedDays.length})`}
            </button>
          )}
        </div>

        {/* Visual Legend */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-sky-200/70 pt-2.5 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-emerald-300 bg-emerald-100" />
            {locale === 'zh' ? '免箱期 ($0)' : 'Free Time'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-teal-300 bg-teal-50" />
            {locale === 'zh' ? '周末/假日顺延 ($0)' : 'Weekend/Holiday Skip'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-dashed border-indigo-400 bg-indigo-50" />
            {locale === 'zh' ? 'FMC 未放行不计钟 ($0)' : 'Pre-Available (FMC)'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border-2 border-sky-500 bg-sky-100" />
            {locale === 'zh' ? '★ 抗辩免责日 ($0)' : '★ Disputed Excused'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-amber-400 bg-amber-100" />
            {locale === 'zh' ? 'T1 阶梯计费' : 'Tier 1'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-orange-400 bg-orange-100" />
            {locale === 'zh' ? 'T2 阶梯计费' : 'Tier 2'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-rose-400 bg-rose-100" />
            {locale === 'zh' ? 'T3+ 高阶梯计费' : 'Tier 3+'}
          </span>
        </div>
      </div>

      {/* Phase Timelines */}
      {result.mode === 'combined' && result.combinedSummary && (
        <PhaseTimelineSection
          title={
            locale === 'zh'
              ? '合并滞港滞箱逐日时间轴 (Combined D&D)'
              : 'Combined Demurrage & Detention Daily Timeline'
          }
          summary={result.combinedSummary}
          days={combinedDays}
          currency={result.currency}
          locale={locale}
          onToggleDate={(date) => onToggleDisputedDay(date, activeReason)}
        />
      )}

      {result.mode === 'separate' && result.demurrageSummary && result.detentionSummary && (
        <>
          <PhaseTimelineSection
            title={
              locale === 'zh'
                ? '阶段一：滞港期逐日时间轴 (Demurrage · 港口内)'
                : 'Phase 1: Demurrage Daily Timeline (Inside Port)'
            }
            summary={result.demurrageSummary}
            days={demurrageDays}
            currency={result.currency}
            locale={locale}
            onToggleDate={(date) => onToggleDisputedDay(date, activeReason)}
          />
          <PhaseTimelineSection
            title={
              locale === 'zh'
                ? '阶段二：滞箱期逐日时间轴 (Detention · 提柜后至还空箱)'
                : 'Phase 2: Detention Daily Timeline (Gate-Out to Empty Return)'
            }
            summary={result.detentionSummary}
            days={detentionDays}
            currency={result.currency}
            locale={locale}
            onToggleDate={(date) => onToggleDisputedDay(date, activeReason)}
          />
        </>
      )}

      {/* Disputed Days Evidence Ledger */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <CalendarX2 className="h-4 w-4 text-sky-600" />
            <h3 className="text-xs font-bold text-slate-900">
              {locale === 'zh'
                ? `已标记抗辩免责日证据清单 (${disputedDays.length})`
                : `Marked Excusable Dispute Days Evidence List (${disputedDays.length})`}
            </h3>
          </div>
          {result.disputeSavingsMinor > 0 && (
            <span className="num-tabular inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              <Check className="h-3.5 w-3.5" />
              {locale === 'zh' ? '抗辩减免 ' : 'Saves '}
              {formatMoney(result.disputeSavingsMinor, result.currency)}
            </span>
          )}
        </div>

        {disputedDays.length === 0 ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5 text-slate-400" />
            {locale === 'zh'
              ? '尚未标记任何抗辩免责日。点击上方日历中任意计费日或免箱日，即可模拟因无预约号、码头关闸或船期延误导致的顺延减免。'
              : 'No disputed days marked yet. Click any day tile above to simulate terminal closure, no-appointment-slot, or vessel delay exclusions.'}
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {[...disputedDays]
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((entry) => (
                <div
                  key={entry.date}
                  className="grid grid-cols-1 items-center gap-2 py-2.5 sm:grid-cols-12"
                >
                  <span className="num-tabular text-xs font-bold text-sky-900 sm:col-span-2">
                    {entry.date}
                  </span>
                  <select
                    value={entry.reason}
                    onChange={(e) =>
                      onUpdateDisputedDay(entry.date, {
                        reason: e.target.value as DisputeReasonCode,
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 sm:col-span-4"
                  >
                    {DISPUTE_REASONS.map((r) => (
                      <option key={r.code} value={r.code}>
                        {locale === 'zh' ? r.labelZh : r.labelEn}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={entry.note ?? ''}
                    placeholder={
                      locale === 'zh'
                        ? '填写抗辩举证备注（如：码头预约截图已存档）'
                        : 'Evidence note (e.g. screenshot of zero terminal slots)'
                    }
                    onChange={(e) =>
                      onUpdateDisputedDay(entry.date, { note: e.target.value })
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-700 focus:border-sky-500 focus:outline-none sm:col-span-5"
                  />
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => onToggleDisputedDay(entry.date, entry.reason)}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Remove disputed day"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>
    </section>
  )
}
