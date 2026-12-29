import { useMemo, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  RotateCcw,
  Search,
  Sliders,
  Tag,
  ToggleLeft,
  ToggleRight,
  X,
} from 'lucide-react'
import {
  countCustomizedThresholds,
  DEFAULT_RULE_THRESHOLDS,
  resolveRuleThresholds,
  RULE_CATALOG,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'
import type { AuditReport } from '@/domain/audit/types'
import type { LearnedChargeAlias } from '@/domain/normalizer/aliasLearner'
import type { Locale } from '../i18n'

interface RuleEngineConfigPanelProps {
  locale: Locale
  ruleConfig: AuditRuleConfig
  currentReport?: AuditReport
  activePolicyCount?: number
  learnedAliases?: LearnedChargeAlias[]
  onRemoveLearnedAlias?: (canonicalId: string, alias: string) => void
  onToggleRule: (ruleId: string) => void
  onUpdateThreshold: <K extends keyof AuditRuleThresholds>(key: K, value: number) => void
  onResetConfig: () => void
  onJumpToPolicies?: () => void
}

export function RuleEngineConfigPanel({
  locale,
  ruleConfig,
  currentReport,
  activePolicyCount = 0,
  learnedAliases = [],
  onRemoveLearnedAlias,
  onToggleRule,
  onUpdateThreshold,
  onResetConfig,
  onJumpToPolicies,
}: RuleEngineConfigPanelProps) {
  const isZh = locale === 'zh'
  const [query, setQuery] = useState('')
  const [viewFilter, setViewFilter] = useState<'all' | 'configurable' | 'disabled'>('all')

  const disabledSet = useMemo(
    () => new Set(ruleConfig.disabledRuleIds),
    [ruleConfig.disabledRuleIds],
  )
  const resolvedThresholds = useMemo(() => resolveRuleThresholds(ruleConfig), [ruleConfig])
  const customThresholdCount = useMemo(
    () => countCustomizedThresholds(ruleConfig),
    [ruleConfig],
  )
  const enabledCount = RULE_CATALOG.length - disabledSet.size
  const configurableCount = RULE_CATALOG.filter((r) => r.thresholdFields.length > 0).length

  const hitCountByRuleId = useMemo(() => {
    const map = new Map<string, number>()
    if (!currentReport) return map
    for (const f of currentReport.findings) {
      map.set(f.ruleId, (map.get(f.ruleId) ?? 0) + 1)
    }
    return map
  }, [currentReport])

  const filteredRules = useMemo(() => {
    const q = query.trim().toLowerCase()
    return RULE_CATALOG.filter((r) => {
      if (viewFilter === 'configurable' && r.thresholdFields.length === 0) return false
      if (viewFilter === 'disabled' && !disabledSet.has(r.ruleId)) return false
      if (!q) return true
      const hay = `${r.code} ${r.ruleId} ${r.nameZh} ${r.nameEn} ${r.logicZh} ${r.logicEn} ${r.basisZh}`.toLowerCase()
      return hay.includes(q)
    })
  }, [query, viewFilter, disabledSet])

  return (
    <div className="space-y-4">
      {/* Top Status & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/80 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
            <Sliders className="h-3.5 w-3.5 text-zinc-500" />
            {isZh
              ? `已启用 ${enabledCount} / ${RULE_CATALOG.length} 条确定性规则`
              : `${enabledCount} / ${RULE_CATALOG.length} Deterministic Rules Enabled`}
          </span>
          {customThresholdCount > 0 && (
            <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              {isZh
                ? `已调阈值 ${customThresholdCount} 项`
                : `${customThresholdCount} custom threshold(s)`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜索 R1–R20 规则或逻辑...' : 'Search R1–R20 rules...'}
              className="w-44 rounded-md border border-zinc-200 bg-white py-1 pl-7 pr-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-md border border-zinc-200 bg-white p-0.5 text-[11px]">
            {(
              [
                { id: 'all', zh: `全部 (${RULE_CATALOG.length})`, en: `All (${RULE_CATALOG.length})` },
                { id: 'configurable', zh: `可调阈值 (${configurableCount})`, en: `Tunable (${configurableCount})` },
                { id: 'disabled', zh: `已停用 (${disabledSet.size})`, en: `Off (${disabledSet.size})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewFilter(tab.id)}
                className={`cursor-pointer rounded px-2 py-0.5 font-medium transition ${
                  viewFilter === tab.id
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                {isZh ? tab.zh : tab.en}
              </button>
            ))}
          </div>

          {(disabledSet.size > 0 || customThresholdCount > 0) && (
            <button
              type="button"
              onClick={onResetConfig}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
            >
              <RotateCcw className="h-3 w-3" />
              {isZh ? '恢复默认' : 'Reset Defaults'}
            </button>
          )}
        </div>
      </div>

      {/* Learned Custom Charge Aliases Strip */}
      {learnedAliases.length > 0 && (
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
              <Tag className="h-3.5 w-3.5 text-zinc-500" />
              {isZh
                ? `已学习的自定义费用别名 (${learnedAliases.length} 条 · 已写入本地词典覆盖)`
                : `Learned Custom Charge Aliases (${learnedAliases.length} saved in local taxonomy)`}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {learnedAliases.map((item) => (
              <span
                key={`${item.canonicalId}::${item.alias}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-800"
              >
                <span className="font-medium text-zinc-950">「{item.alias}」</span>
                <span className="text-zinc-400">→</span>
                <span className="text-zinc-600">{isZh ? item.nameZh : item.nameEn}</span>
                {onRemoveLearnedAlias && (
                  <button
                    type="button"
                    onClick={() => onRemoveLearnedAlias(item.canonicalId, item.alias)}
                    aria-label={`Remove alias ${item.alias}`}
                    className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-red-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Rule Cards List */}
      <div className="space-y-2.5">
        {filteredRules.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-200 py-10 text-center text-xs text-zinc-500">
            {isZh ? '当前筛选条件下无匹配规则' : 'No rules match the current filter'}
          </div>
        ) : (
          filteredRules.map((rule) => {
            const enabled = !disabledSet.has(rule.ruleId)
            const hitCount = hitCountByRuleId.get(rule.ruleId) ?? 0

            return (
              <article
                key={rule.ruleId}
                className={`rounded-lg border p-3.5 transition ${
                  enabled
                    ? 'border-zinc-200 bg-white'
                    : 'border-zinc-200/80 bg-zinc-50/80 opacity-75'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                        enabled ? 'bg-zinc-950 text-white' : 'bg-zinc-300 text-zinc-700'
                      }`}
                    >
                      {rule.code}
                    </span>
                    <h3 className="text-xs font-semibold text-zinc-950">
                      {isZh ? rule.nameZh : rule.nameEn}
                    </h3>
                    <span className="font-mono text-[10px] text-zinc-400">{rule.ruleId}</span>
                    {enabled && currentReport && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          hitCount > 0
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {hitCount > 0
                          ? isZh
                            ? `本单命中 ${hitCount} 处`
                            : `${hitCount} hit(s)`
                          : isZh
                            ? '本单通过 ✓'
                            : 'Pass ✓'}
                      </span>
                    )}
                    {!enabled && (
                      <span className="rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                        {isZh ? '已停用' : 'Disabled'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`${rule.code} ${enabled ? 'enabled' : 'disabled'}`}
                    onClick={() => onToggleRule(rule.ruleId)}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                    }`}
                  >
                    {enabled ? (
                      <>
                        <ToggleRight className="h-3.5 w-3.5 text-emerald-600" />
                        {isZh ? '启用中' : 'On'}
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="h-3.5 w-3.5 text-zinc-400" />
                        {isZh ? '已关闭' : 'Off'}
                      </>
                    )}
                  </button>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-zinc-600">
                  {isZh ? rule.logicZh : rule.logicEn}
                </p>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span className="inline-flex items-center gap-1">
                    <BookOpen className="h-3 w-3 text-zinc-400" />
                    <span>{isZh ? '审计依据：' : 'Basis: '}</span>
                    <span className="text-zinc-700">{isZh ? rule.basisZh : rule.basisEn}</span>
                  </span>

                  {rule.ruleId === 'R14_CUSTOM_POLICY' && onJumpToPolicies && (
                    <button
                      type="button"
                      onClick={onJumpToPolicies}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-900 hover:text-white"
                    >
                      {isZh
                        ? `配置企业自定义红线 (${activePolicyCount} 条生效)`
                        : `Configure Custom Policies (${activePolicyCount} active)`}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {/* Inline Threshold Configuration Controls */}
                {rule.thresholdFields.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-3 rounded-md border border-zinc-100 bg-zinc-50/80 px-3 py-2">
                    {rule.thresholdFields.map((field) => {
                      const val = resolvedThresholds[field.key]
                      const isModified = val !== DEFAULT_RULE_THRESHOLDS[field.key]
                      return (
                        <label
                          key={field.key}
                          className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-700"
                        >
                          <span className="font-medium">
                            {isZh ? field.labelZh : field.labelEn}
                          </span>
                          <input
                            type="number"
                            min={field.min}
                            max={field.max}
                            step={field.step}
                            disabled={!enabled}
                            value={val}
                            onChange={(e) => {
                              const parsed = Number(e.target.value)
                              if (Number.isFinite(parsed)) {
                                onUpdateThreshold(field.key, parsed)
                              }
                            }}
                            className={`num-tabular w-20 rounded border px-2 py-0.5 font-mono text-xs font-semibold focus:border-zinc-900 focus:outline-none disabled:bg-zinc-100 disabled:text-zinc-400 ${
                              isModified
                                ? 'border-amber-400 bg-amber-50/60 text-amber-950'
                                : 'border-zinc-200 bg-white text-zinc-900'
                            }`}
                          />
                          <span className="text-[10px] text-zinc-500">
                            {field.unit} ({field.min}–{field.max})
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>
    </div>
  )
}
