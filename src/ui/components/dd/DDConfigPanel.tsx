import { useState } from 'react'
import { Anchor, Calendar, Plus, X } from 'lucide-react'
import {
  DEFAULT_RULES_PACK,
  type CurrencyCode,
  type DDDayType,
  type DDMode,
  type DDTariffTemplate,
  type RulesPack,
} from '@/rules'
import type { DDCalculationInput } from '@/domain/dd/ddCalculator'
import { parseIsoDate } from '@/domain/primitives/isoDate'
import type { Locale } from '../../i18n'

const CURRENCIES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'CNY', 'HKD', 'JPY']

interface DDConfigPanelProps {
  locale: Locale
  activeTemplateId: string | null
  input: DDCalculationInput
  rulesPack?: RulesPack
  onSelectTemplate: (template: DDTariffTemplate) => void
  onChange: (next: DDCalculationInput) => void
}

export function DDConfigPanel({
  locale,
  activeTemplateId,
  input,
  rulesPack = DEFAULT_RULES_PACK,
  onSelectTemplate,
  onChange,
}: DDConfigPanelProps) {
  const [customHoliday, setCustomHoliday] = useState('')
  const templates = rulesPack.ddTariffs.templates
  const holidayPresets = Object.entries(rulesPack.ddTariffs.holidayPresets)

  const update = <K extends keyof DDCalculationInput>(key: K, value: DDCalculationInput[K]) => {
    onChange({ ...input, [key]: value })
  }

  const handleApplyHolidayPreset = (presetId: string) => {
    if (!presetId) {
      update('holidays', [])
      return
    }
    const preset = rulesPack.ddTariffs.holidayPresets[presetId]
    if (preset) {
      update('holidays', [...preset.dates])
    }
  }

  const handleAddCustomHoliday = () => {
    const trimmed = customHoliday.trim()
    if (!trimmed) return
    try {
      parseIsoDate(trimmed)
      const current = input.holidays ?? []
      if (!current.includes(trimmed)) {
        update('holidays', [...current, trimmed].sort())
      }
      setCustomHoliday('')
    } catch {
      // Ignore invalid date input
    }
  }

  const handleRemoveHoliday = (date: string) => {
    update(
      'holidays',
      (input.holidays ?? []).filter((d) => d !== date),
    )
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      {/* Carrier / Port Reference Templates Strip */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Anchor className="h-4 w-4 text-teal-600" />
            <span>
              {locale === 'zh'
                ? '开源港口 / 船东参考费率模板：'
                : 'Open-Source Carrier / Port Reference Templates:'}
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            {locale === 'zh'
              ? '仅供参考模板 · 请按提单/合同约定在下方微调阶梯费率'
              : 'Reference templates — adjust free days & tiers below per your B/L or contract'}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-2">
          {templates.map((tpl) => {
            const active = tpl.id === activeTemplateId
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onSelectTemplate(tpl)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                }`}
              >
                {locale === 'zh' ? tpl.portNameZh : tpl.portNameEn} · {tpl.containerType}{' '}
                <span className="opacity-70">({tpl.mode === 'separate' ? 'Sep' : 'Comb'})</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Core Dates + Billing Rules Grid */}
      <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3.5 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold text-slate-600">
            {locale === 'zh' ? '卸船 / 抵港日 (ATA)' : 'Discharge Date'}
          </span>
          <input
            type="date"
            value={input.dischargeDate}
            onChange={(e) => e.target.value && update('dischargeDate', e.target.value)}
            className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span
            className="font-medium text-indigo-700"
            title={
              locale === 'zh'
                ? 'FMC 规则：柜子卸船但码头未放行前不消耗免箱期'
                : 'FMC rule: free time does not start until container is actually available'
            }
          >
            {locale === 'zh' ? '可提柜日 (可选·FMC)' : 'Available Date (Opt.)'}
          </span>
          <input
            type="date"
            value={input.availableDate ?? ''}
            onChange={(e) => update('availableDate', e.target.value || undefined)}
            className="num-tabular rounded-lg border border-indigo-200 bg-indigo-50/30 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold text-slate-600">
            {locale === 'zh' ? '实际提重柜日 (Gate-Out)' : 'Gate-Out Full Date'}
          </span>
          <input
            type="date"
            value={input.gateOutFullDate}
            onChange={(e) => e.target.value && update('gateOutFullDate', e.target.value)}
            className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold text-slate-600">
            {locale === 'zh' ? '还空箱日 (Empty Return)' : 'Empty Return Date'}
          </span>
          <input
            type="date"
            value={input.emptyReturnDate}
            onChange={(e) => e.target.value && update('emptyReturnDate', e.target.value)}
            className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold text-rose-700">
            {locale === 'zh' ? `账单实收 D&D (${input.currency})` : `Carrier Billed (${input.currency})`}
          </span>
          <input
            type="number"
            min={0}
            step="any"
            value={input.billedAmount ?? ''}
            placeholder="2200"
            onChange={(e) => {
              const raw = e.target.value.trim()
              update('billedAmount', raw === '' ? undefined : Math.max(0, Number(raw) || 0))
            }}
            className="num-tabular rounded-lg border border-rose-200 bg-rose-50/40 px-2.5 py-1.5 text-xs font-bold text-rose-900 focus:border-rose-500 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{locale === 'zh' ? '币种' : 'CCY'}</span>
            <select
              value={input.currency}
              onChange={(e) => update('currency', e.target.value as CurrencyCode)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-900"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{locale === 'zh' ? '柜量' : 'Cntrs'}</span>
            <input
              type="number"
              min={1}
              value={input.containerCount}
              onChange={(e) =>
                update('containerCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))
              }
              className="num-tabular rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-900"
            />
          </label>
        </div>

        {/* Row 2: Calculation Rules */}
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh' ? '计费模式' : 'Billing Mode'}
          </span>
          <select
            value={input.mode}
            onChange={(e) => update('mode', e.target.value as DDMode)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
          >
            <option value="separate">
              {locale === 'zh' ? '分开计算 (Dem + Det)' : 'Separate (Dem + Det)'}
            </option>
            <option value="combined">
              {locale === 'zh' ? '合并计算 (Combined)' : 'Combined D&D'}
            </option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh' ? '免箱期口径' : 'Free-Time Days'}
          </span>
          <select
            value={input.freeTimeDayType}
            onChange={(e) => update('freeTimeDayType', e.target.value as DDDayType)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            <option value="working">
              {locale === 'zh' ? '工作日 (跳过周末/假日)' : 'Working Days (Skip Wknd/Hol)'}
            </option>
            <option value="calendar">
              {locale === 'zh' ? '自然日 (含周末)' : 'Calendar Days'}
            </option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh' ? '超期计费口径' : 'Billable Days'}
          </span>
          <select
            value={input.chargeableDayType}
            onChange={(e) => update('chargeableDayType', e.target.value as DDDayType)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            <option value="calendar">
              {locale === 'zh' ? '自然日 (行业主流)' : 'Calendar Days (Standard)'}
            </option>
            <option value="working">
              {locale === 'zh' ? '工作日 (仅工作日计费)' : 'Working Days Only'}
            </option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh' ? '起算日规则' : 'Clock Start Rule'}
          </span>
          <select
            value={input.startDayInclusive ? 'inclusive' : 'next_day'}
            onChange={(e) => update('startDayInclusive', e.target.value === 'inclusive')}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            <option value="next_day">
              {locale === 'zh' ? '次日起算 (美线常见)' : 'Next Day (US Standard)'}
            </option>
            <option value="inclusive">
              {locale === 'zh' ? '当天起算 (欧线常见)' : 'Start Day Inclusive (EU)'}
            </option>
          </select>
        </label>

        {/* Holiday Preset & Custom Holiday Adder */}
        <div className="col-span-2 flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh'
              ? `港口法定假日预设 (已启用 ${input.holidays?.length ?? 0} 天)`
              : `Port Holiday Calendar (${input.holidays?.length ?? 0} days)`}
          </span>
          <div className="flex items-center gap-1.5">
            <select
              defaultValue=""
              onChange={(e) => handleApplyHolidayPreset(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
            >
              <option value="">
                {locale === 'zh' ? '载入假日预设 / 清空...' : 'Load holiday preset...'}
              </option>
              {holidayPresets.map(([id, preset]) => (
                <option key={id} value={id}>
                  {locale === 'zh' ? preset.nameZh : preset.nameEn}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={customHoliday}
              onChange={(e) => setCustomHoliday(e.target.value)}
              className="num-tabular w-32 rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-800"
              aria-label="Add custom holiday date"
            />
            <button
              type="button"
              onClick={handleAddCustomHoliday}
              className="inline-flex cursor-pointer items-center rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-700 hover:bg-slate-100"
              title={locale === 'zh' ? '添加自定义港口假日' : 'Add custom holiday'}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Active Holidays Strip (compact removable pills) */}
      {(input.holidays?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            <Calendar className="h-3 w-3" />
            {locale === 'zh' ? '假日表：' : 'Holidays:'}
          </span>
          {(input.holidays ?? []).map((date) => (
            <span
              key={date}
              className="num-tabular inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800"
            >
              {date}
              <button
                type="button"
                onClick={() => handleRemoveHoliday(date)}
                className="cursor-pointer text-teal-600 hover:text-rose-600"
                aria-label={`Remove holiday ${date}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </section>
  )
}
