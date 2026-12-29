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
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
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
  const ddFreshness = evaluateRulesPackFreshness(rulesPack).packs.ddTariffs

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
    <section className="space-y-3.5 rounded-lg border border-zinc-200 bg-white p-4">
      {/* Carrier / Port Reference Templates Strip */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-900">
            <Anchor className="h-3.5 w-3.5 text-zinc-400" />
            <span>
              {locale === 'zh'
                ? '港口 / 船东参考费率模板'
                : 'Carrier / Port Reference Templates'}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                ddFreshness.status === 'stale'
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-500'
              }`}
            >
              {locale === 'zh'
                ? `基准 ${ddFreshness.updatedAt} · v${ddFreshness.version}${ddFreshness.status === 'stale' ? ' · 建议核验最新船东费率' : ' · 可自定义覆盖'}`
                : `Ref ${ddFreshness.updatedAt} · v${ddFreshness.version}${ddFreshness.status === 'stale' ? ' · Review Carrier Rates' : ' · Customizable'}`}
            </span>
          </div>
          <span className="text-[11px] text-zinc-400">
            {locale === 'zh'
              ? '仅供参考基准，请按提单或合约约定在下方微调免箱期与阶梯费率'
              : 'Reference tariffs — adjust free days & tiers below per your B/L or contract'}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {templates.map((tpl) => {
            const active = tpl.id === activeTemplateId
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onSelectTemplate(tpl)}
                className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-zinc-950 bg-zinc-950 text-white'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100'
                }`}
              >
                {locale === 'zh' ? tpl.portNameZh : tpl.portNameEn} · {tpl.containerType}{' '}
                <span className="opacity-65">({tpl.mode === 'separate' ? 'Sep' : 'Comb'})</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Core Dates + Billing Rules Grid */}
      <div className="grid grid-cols-2 gap-3 border-t border-zinc-100 pt-3.5 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '卸船 / 抵港日 (ATA)' : 'Discharge Date'}
          </span>
          <input
            type="date"
            value={input.dischargeDate}
            onChange={(e) => e.target.value && update('dischargeDate', e.target.value)}
            className="num-tabular rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span
            className="text-[11px] font-medium text-zinc-600"
            title={
              locale === 'zh'
                ? 'US FMC 规则：柜子卸船但码头未放行前不消耗免箱期'
                : 'FMC rule: free time does not start until container is actually available'
            }
          >
            {locale === 'zh' ? '可提柜日 (可选 · FMC)' : 'Available Date (Opt.)'}
          </span>
          <input
            type="date"
            value={input.availableDate ?? ''}
            onChange={(e) => update('availableDate', e.target.value || undefined)}
            className="num-tabular rounded-md border border-zinc-200 bg-zinc-50/70 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '实际提重柜日 (Gate-Out)' : 'Gate-Out Full Date'}
          </span>
          <input
            type="date"
            value={input.gateOutFullDate}
            onChange={(e) => e.target.value && update('gateOutFullDate', e.target.value)}
            className="num-tabular rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '还空箱日 (Empty Return)' : 'Empty Return Date'}
          </span>
          <input
            type="date"
            value={input.emptyReturnDate}
            onChange={(e) => e.target.value && update('emptyReturnDate', e.target.value)}
            className="num-tabular rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[11px] font-semibold text-red-700">
            {locale === 'zh' ? `账单实收 D&D (${input.currency})` : `Carrier Billed (${input.currency})`}
          </span>
          <input
            type="number"
            min={0}
            step="any"
            value={input.billedAmount ?? ''}
            placeholder="2200"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const raw = e.target.value.trim()
              update('billedAmount', raw === '' ? undefined : Math.max(0, Number(raw) || 0))
            }}
            className="num-tabular rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-950 focus:border-red-600 focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[11px] font-medium text-zinc-500">{locale === 'zh' ? '币种' : 'CCY'}</span>
            <select
              value={input.currency}
              onChange={(e) => update('currency', e.target.value as CurrencyCode)}
              className="rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[11px] font-medium text-zinc-500">{locale === 'zh' ? '柜量' : 'Cntrs'}</span>
            <input
              type="number"
              min={1}
              value={input.containerCount}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) =>
                update('containerCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))
              }
              className="num-tabular rounded-md border border-zinc-200 px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </label>
        </div>

        {/* Row 2: Calculation Rules */}
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '计费模式' : 'Billing Mode'}
          </span>
          <select
            value={input.mode}
            onChange={(e) => update('mode', e.target.value as DDMode)}
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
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
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '免箱期口径' : 'Free-Time Days'}
          </span>
          <select
            value={input.freeTimeDayType}
            onChange={(e) => update('freeTimeDayType', e.target.value as DDDayType)}
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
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
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '超期计费口径' : 'Billable Days'}
          </span>
          <select
            value={input.chargeableDayType}
            onChange={(e) => update('chargeableDayType', e.target.value as DDDayType)}
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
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
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh' ? '起算日规则' : 'Clock Start Rule'}
          </span>
          <select
            value={input.startDayInclusive ? 'inclusive' : 'next_day'}
            onChange={(e) => update('startDayInclusive', e.target.value === 'inclusive')}
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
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
          <span className="text-[11px] font-medium text-zinc-500">
            {locale === 'zh'
              ? `港口法定假日预设 (已启用 ${input.holidays?.length ?? 0} 天)`
              : `Port Holiday Calendar (${input.holidays?.length ?? 0} days)`}
          </span>
          <div className="flex items-center gap-1.5">
            <select
              defaultValue=""
              onChange={(e) => handleApplyHolidayPreset(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none"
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
              onKeyDown={(e) => {
                if (e.key === 'Enter' && customHoliday.trim()) {
                  e.preventDefault()
                  handleAddCustomHoliday()
                }
              }}
              className="num-tabular w-32 rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none"
              aria-label="Add custom holiday date"
            />
            <button
              type="button"
              onClick={handleAddCustomHoliday}
              className="inline-flex cursor-pointer items-center rounded-md border border-zinc-200 bg-zinc-50 p-1.5 text-zinc-700 hover:bg-zinc-100"
              title={locale === 'zh' ? '添加自定义港口假日' : 'Add custom holiday'}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Active Holidays Strip (compact removable pills) */}
      {(input.holidays?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
            <Calendar className="h-3 w-3" />
            {locale === 'zh' ? '假日表：' : 'Holidays:'}
          </span>
          {(input.holidays ?? []).map((date) => (
            <span
              key={date}
              className="num-tabular inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-700"
            >
              {date}
              <button
                type="button"
                onClick={() => handleRemoveHoliday(date)}
                className="cursor-pointer text-zinc-400 hover:text-red-700"
                aria-label={`Remove holiday ${date}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
          {(input.holidays?.length ?? 0) >= 2 && (
            <button
              type="button"
              onClick={() => update('holidays', [])}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500 underline underline-offset-2 hover:text-red-700"
            >
              {locale === 'zh' ? '清空假日' : 'Clear all'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
