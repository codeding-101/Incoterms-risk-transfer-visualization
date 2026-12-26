import { Plus, Trash2 } from 'lucide-react'
import type { CurrencyCode, DDMode, DDSchedule, DDTier } from '@/rules/types'
import type { Locale } from '../../i18n'

interface SingleScheduleEditorProps {
  locale: Locale
  title: string
  accentClass: string
  currency: CurrencyCode
  schedule: DDSchedule
  onChange: (next: DDSchedule) => void
}

function SingleScheduleEditor({
  locale,
  title,
  accentClass,
  currency,
  schedule,
  onChange,
}: SingleScheduleEditorProps) {
  const updateTier = (idx: number, patch: Partial<DDTier>) => {
    const nextTiers = schedule.tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t))
    onChange({ ...schedule, tiers: nextTiers })
  }

  const addTier = () => {
    const last = schedule.tiers[schedule.tiers.length - 1]
    const nextFrom = last ? (last.toDay ?? last.fromDay + 3) + 1 : 1
    const updatedPrev = schedule.tiers.map((t, idx) =>
      idx === schedule.tiers.length - 1 && t.toDay === null
        ? { ...t, toDay: nextFrom - 1 }
        : t,
    )
    onChange({
      ...schedule,
      tiers: [
        ...updatedPrev,
        {
          fromDay: nextFrom,
          toDay: null,
          dailyRate: last ? Math.round(last.dailyRate * 1.25) : 200,
        },
      ],
    })
  }

  const removeTier = (idx: number) => {
    if (schedule.tiers.length <= 1) return
    onChange({
      ...schedule,
      tiers: schedule.tiers.filter((_, i) => i !== idx),
    })
  }

  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${accentClass}`} />
          <h3 className="text-xs font-semibold text-zinc-900">{title}</h3>
        </div>

        <label className="flex items-center gap-1.5 text-xs">
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '免费天数 (Free Time)' : 'Free Days'}
          </span>
          <input
            type="number"
            min={0}
            max={90}
            value={schedule.freeDays}
            onChange={(e) =>
              onChange({
                ...schedule,
                freeDays: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
              })
            }
            className="num-tabular w-16 rounded-md border border-zinc-300 px-2 py-1 text-right text-xs font-semibold text-zinc-950 focus:border-zinc-900 focus:outline-none"
          />
          <span className="text-[11px] text-zinc-400">{locale === 'zh' ? '天' : 'd'}</span>
        </label>
      </div>

      <div className="mt-3 space-y-2">
        <div className="grid grid-cols-12 gap-2 text-[11px] font-medium text-zinc-400">
          <span className="col-span-2">{locale === 'zh' ? '阶梯' : 'Tier'}</span>
          <span className="col-span-3">{locale === 'zh' ? '起始超期日' : 'From Day'}</span>
          <span className="col-span-3">{locale === 'zh' ? '截止日 (空=∞)' : 'To Day (∞)'}</span>
          <span className="col-span-3 text-right">
            {locale === 'zh' ? `日费率 (${currency})` : `Rate (${currency}/d)`}
          </span>
          <span className="col-span-1" />
        </div>

        {schedule.tiers.map((tier, idx) => (
          <div key={idx} className="grid grid-cols-12 items-center gap-2">
            <span className="col-span-2">
              <span
                className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  idx === 0
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : idx === 1
                      ? 'border-orange-200 bg-orange-50 text-orange-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                T{idx + 1}
              </span>
            </span>

            <input
              type="number"
              min={1}
              value={tier.fromDay}
              onChange={(e) =>
                updateTier(idx, { fromDay: Math.max(1, Math.trunc(Number(e.target.value) || 1)) })
              }
              className="num-tabular col-span-3 rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />

            <input
              type="number"
              min={tier.fromDay}
              value={tier.toDay ?? ''}
              placeholder="∞"
              onChange={(e) => {
                const raw = e.target.value.trim()
                updateTier(idx, {
                  toDay:
                    raw === '' ? null : Math.max(tier.fromDay, Math.trunc(Number(raw) || tier.fromDay)),
                })
              }}
              className="num-tabular col-span-3 rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
            />

            <input
              type="number"
              min={0}
              step="any"
              value={tier.dailyRate}
              onChange={(e) =>
                updateTier(idx, { dailyRate: Math.max(0, Number(e.target.value) || 0) })
              }
              className="num-tabular col-span-3 rounded-md border border-zinc-200 px-2 py-1 text-right text-xs font-semibold text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />

            <div className="col-span-1 flex justify-end">
              <button
                type="button"
                disabled={schedule.tiers.length <= 1}
                onClick={() => removeTier(idx)}
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Delete tier"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={addTier}
          className="mt-1 inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-zinc-300 px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-900 hover:bg-zinc-50 hover:text-zinc-950"
        >
          <Plus className="h-3 w-3" />
          {locale === 'zh' ? '新增费率阶梯' : 'Add Rate Tier'}
        </button>
      </div>
    </div>
  )
}

interface DDTierEditorProps {
  locale: Locale
  mode: DDMode
  currency: CurrencyCode
  combinedSchedule: DDSchedule
  demurrageSchedule: DDSchedule
  detentionSchedule: DDSchedule
  onChangeCombined: (next: DDSchedule) => void
  onChangeDemurrage: (next: DDSchedule) => void
  onChangeDetention: (next: DDSchedule) => void
}

export function DDTierEditor({
  locale,
  mode,
  currency,
  combinedSchedule,
  demurrageSchedule,
  detentionSchedule,
  onChangeCombined,
  onChangeDemurrage,
  onChangeDetention,
}: DDTierEditorProps) {
  if (mode === 'combined') {
    return (
      <SingleScheduleEditor
        locale={locale}
        title={
          locale === 'zh'
            ? '合并滞港滞箱费率阶梯 (Combined D&D)'
            : 'Combined Demurrage & Detention Tiers'
        }
        accentClass="bg-zinc-900"
        currency={currency}
        schedule={combinedSchedule}
        onChange={onChangeCombined}
      />
    )
  }

  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
      <SingleScheduleEditor
        locale={locale}
        title={
          locale === 'zh'
            ? '滞港费阶梯 (Demurrage · 卸船 → 提重柜)'
            : 'Demurrage Tiers (Discharge → Gate-Out)'
        }
        accentClass="bg-amber-600"
        currency={currency}
        schedule={demurrageSchedule}
        onChange={onChangeDemurrage}
      />
      <SingleScheduleEditor
        locale={locale}
        title={
          locale === 'zh'
            ? '滞箱费阶梯 (Detention · 提重柜 → 还空箱)'
            : 'Detention Tiers (Gate-Out → Empty Return)'
        }
        accentClass="bg-red-700"
        currency={currency}
        schedule={detentionSchedule}
        onChange={onChangeDetention}
      />
    </div>
  )
}
