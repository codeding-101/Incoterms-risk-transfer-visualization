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

  let cardClasses = 'border-zinc-200 bg-zinc-50 text-zinc-500 hover:border-zinc-400'
  let statusBadge = ''
  let badgeClasses = 'bg-zinc-200/80 text-zinc-600'

  switch (day.status) {
    case 'unavailable_pre_clock':
      cardClasses = 'border-dashed border-zinc-400 bg-zinc-50 text-zinc-700'
      statusBadge = locale === 'zh' ? '未放行' : 'Unavail'
      badgeClasses = 'border border-zinc-300 bg-white text-zinc-700'
      break
    case 'pre_clock':
      cardClasses = 'border-zinc-200 bg-zinc-100/70 text-zinc-500'
      statusBadge = locale === 'zh' ? '起算日' : 'Anchor'
      badgeClasses = 'bg-zinc-200 text-zinc-600'
      break
    case 'free_time':
      cardClasses = 'border-zinc-200 bg-white text-zinc-900 hover:border-zinc-500'
      statusBadge = locale === 'zh' ? `免箱 F${day.freeDayNumber}` : `Free F${day.freeDayNumber}`
      badgeClasses = 'border border-emerald-200 bg-emerald-50 text-emerald-800'
      break
    case 'free_weekend_holiday':
    case 'non_billable_holiday':
      cardClasses = 'border-zinc-200 bg-zinc-50/90 text-zinc-700 hover:border-zinc-500'
      statusBadge = day.isHoliday
        ? locale === 'zh'
          ? '假日顺延'
          : 'Holiday'
        : locale === 'zh'
          ? '周末顺延'
          : 'Weekend'
      badgeClasses = 'border border-zinc-200 bg-white text-zinc-600'
      break
    case 'disputed_excused': {
      const reasonMeta = day.disputeReason ? getDisputeReasonMeta(day.disputeReason) : null
      cardClasses = 'border-2 border-zinc-950 bg-zinc-100/90 text-zinc-950 hover:bg-zinc-200/70'
      statusBadge = reasonMeta
        ? locale === 'zh'
          ? `免责 · ${reasonMeta.shortZh}`
          : `Excused · ${reasonMeta.shortEn}`
        : locale === 'zh'
          ? '抗辩免责'
          : 'Excused'
      badgeClasses = 'bg-zinc-950 text-white'
      break
    }
    case 'billable': {
      const tier = day.tierIndex ?? 1
      if (tier === 1) {
        cardClasses = 'border-amber-200 bg-amber-50/60 text-zinc-950 hover:border-zinc-900'
        badgeClasses = 'border border-amber-200 bg-amber-100/80 text-amber-900'
      } else if (tier === 2) {
        cardClasses = 'border-orange-200 bg-orange-50/70 text-zinc-950 hover:border-zinc-900'
        badgeClasses = 'border border-orange-200 bg-orange-100/80 text-orange-900'
      } else {
        cardClasses = 'border-red-200 bg-red-50/70 text-zinc-950 hover:border-zinc-900'
        badgeClasses = 'border border-red-200 bg-red-100/80 text-red-800'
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
      className={`flex flex-col justify-between rounded-lg border p-2.5 text-left transition ${cardClasses} ${
        interactive ? 'cursor-pointer' : 'cursor-default opacity-80'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="num-tabular text-xs font-semibold">{shortDate}</span>
        <span
          className={`text-[10px] font-medium ${
            day.isHoliday ? 'font-semibold text-zinc-900' : 'text-zinc-400'
          }`}
        >
          {weekday}
        </span>
      </div>

      <div className="mt-2">
        <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${badgeClasses}`}>
          {statusBadge}
        </span>
      </div>

      <div className="num-tabular mt-2 text-right text-xs font-semibold">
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
    <div className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
        <div>
          <h3 className="text-[13px] font-semibold text-zinc-950">{title}</h3>
          <p className="num-tabular mt-0.5 text-[11px] text-zinc-500">
            {summary.startDate} → {summary.endDate} ({summary.totalSpanDays}{' '}
            {locale === 'zh' ? '天跨度' : 'days span'} ·{' '}
            {locale === 'zh'
              ? `免箱 ${summary.freeDaysUsed}/${summary.freeDaysAllowance} · 假日顺延 ${summary.skippedWeekendHolidayDays} · 抗辩 ${summary.disputedExcusedDays} · 计费 ${summary.chargeableDays}`
              : `Free ${summary.freeDaysUsed}/${summary.freeDaysAllowance} · Skip ${summary.skippedWeekendHolidayDays} · Disputed ${summary.disputedExcusedDays} · Billable ${summary.chargeableDays}`}
            )
          </p>
        </div>

        <span className="num-tabular rounded-md bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-white">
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
    <section className="space-y-3.5">
      {/* Interactive Brush Bar + Color Legend */}
      <div className="rounded-lg border border-zinc-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh'
                ? '抗辩免责标记（点击下方任意日期即可切换免责状态）：'
                : 'Dispute Brush (click any day below to excuse it):'}
            </span>
            <select
              value={activeReason}
              onChange={(e) => setActiveReason(e.target.value as DisputeReasonCode)}
              className="rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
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
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
            >
              <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh'
                ? `清空抗辩日 (${disputedDays.length})`
                : `Clear Disputed (${disputedDays.length})`}
            </button>
          )}
        </div>

        {/* Visual Legend */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-zinc-100 pt-2.5 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-emerald-200 bg-emerald-50" />
            {locale === 'zh' ? '免箱期 ($0)' : 'Free Time'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-zinc-300 bg-zinc-100" />
            {locale === 'zh' ? '周末/假日顺延 ($0)' : 'Weekend/Holiday Skip'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-dashed border-zinc-400 bg-zinc-50" />
            {locale === 'zh' ? 'FMC 未放行不计钟 ($0)' : 'Pre-Available (FMC)'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border-2 border-zinc-950 bg-zinc-200" />
            {locale === 'zh' ? '抗辩免责日 ($0)' : 'Disputed Excused'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" />
            {locale === 'zh' ? 'T1 阶梯计费' : 'Tier 1'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-orange-300 bg-orange-50" />
            {locale === 'zh' ? 'T2 阶梯计费' : 'Tier 2'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded border border-red-300 bg-red-50" />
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
      <div className="rounded-lg border border-zinc-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
          <div className="flex items-center gap-1.5">
            <CalendarX2 className="h-3.5 w-3.5 text-zinc-500" />
            <h3 className="text-xs font-semibold text-zinc-900">
              {locale === 'zh'
                ? `已标记抗辩免责日证据清单 (${disputedDays.length})`
                : `Marked Excusable Dispute Days Evidence List (${disputedDays.length})`}
            </h3>
          </div>
          {result.disputeSavingsMinor > 0 && (
            <span className="num-tabular inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              <Check className="h-3 w-3" />
              {locale === 'zh' ? '抗辩减免 ' : 'Saves '}
              {formatMoney(result.disputeSavingsMinor, result.currency)}
            </span>
          )}
        </div>

        {disputedDays.length === 0 ? (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-zinc-500">
            <Info className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh'
              ? '尚未标记任何抗辩免责日。点击上方日历中任意计费日或免箱日，即可模拟因无预约号、码头关闸或船期延误导致的顺延减免。'
              : 'No disputed days marked yet. Click any day tile above to simulate terminal closure, no-appointment-slot, or vessel delay exclusions.'}
          </p>
        ) : (
          <div className="mt-3 divide-y divide-zinc-100">
            {[...disputedDays]
              .sort((a, b) => a.date.localeCompare(b.date))
              .map((entry) => (
                <div
                  key={entry.date}
                  className="grid grid-cols-1 items-center gap-2 py-2.5 sm:grid-cols-12"
                >
                  <span className="num-tabular font-mono text-xs font-semibold text-zinc-900 sm:col-span-2">
                    {entry.date}
                  </span>
                  <select
                    value={entry.reason}
                    onChange={(e) =>
                      onUpdateDisputedDay(entry.date, {
                        reason: e.target.value as DisputeReasonCode,
                      })
                    }
                    className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none sm:col-span-4"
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
                    className="rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 focus:border-zinc-900 focus:outline-none sm:col-span-5"
                  />
                  <div className="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      onClick={() => onToggleDisputedDay(entry.date, entry.reason)}
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-700"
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
