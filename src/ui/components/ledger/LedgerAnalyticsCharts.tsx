import { useMemo, useState } from 'react'
import { Compass, PieChart, ShieldCheck, Target } from 'lucide-react'
import { evaluateFreightBudgetControl } from '@/domain/analytics/budgetControl'
import type { LedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import { formatMoney } from '@/domain/primitives/money'
import type { Locale } from '../../i18n'

const BUDGET_STORAGE_KEY = 'freightlint:monthly-budget:v1'

function loadSavedBudget(defaultVal: number): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(BUDGET_STORAGE_KEY)
      if (raw && Number.isFinite(Number(raw)) && Number(raw) > 0) return raw
    }
  } catch {
    // ignore storage errors
  }
  return String(defaultVal)
}

interface LedgerAnalyticsChartsProps {
  locale: Locale
  analytics: LedgerVisualAnalytics
}

export function LedgerAnalyticsCharts({ locale, analytics }: LedgerAnalyticsChartsProps) {
  const isZh = locale === 'zh'
  const ccy = analytics.primaryCurrency
  const defaultBudget = ccy === 'CNY' ? 180000 : ccy === 'JPY' ? 3500000 : 25000
  const [budgetInput, setBudgetInput] = useState<string>(() => loadSavedBudget(defaultBudget))

  const handleBudgetChange = (val: string) => {
    setBudgetInput(val)
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(BUDGET_STORAGE_KEY, val)
      }
    } catch {
      // ignore storage errors
    }
  }

  const budgetReport = useMemo(
    () =>
      evaluateFreightBudgetControl({
        monthlySeries: analytics.monthlySeries,
        currency: ccy,
        monthlyBudgetMajor: Number(budgetInput) || 0,
      }),
    [analytics.monthlySeries, ccy, budgetInput],
  )

  const topRules = analytics.ruleSavingsPareto.slice(0, 6)
  const maxRuleMinor = Math.max(1, ...topRules.map((r) => r.totalDisputedMinor))
  const topLanes = analytics.laneBenchmarks.slice(0, 6)

  if (topRules.length === 0 && topLanes.length === 0) return null

  const latest = budgetReport.latestMonth
  const statusBadge = (() => {
    if (!latest || latest.status === 'no_budget') return null
    if (latest.status === 'saved_by_audit') {
      return {
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        text: isZh ? '审计核减拉回预算内 ✓' : 'Brought Under Budget by Audit ✓',
      }
    }
    if (latest.status === 'over_budget') {
      return {
        cls: 'border-red-200 bg-red-50 text-red-700',
        text: isZh ? '审定仍超预算' : 'Over Budget',
      }
    }
    if (latest.status === 'near_limit') {
      return {
        cls: 'border-amber-200 bg-amber-50 text-amber-800',
        text: isZh ? '逼近预算红线 (≥85%)' : 'Near Budget Cap (≥85%)',
      }
    }
    return {
      cls: 'border-zinc-200 bg-zinc-50 text-zinc-700',
      text: isZh ? '预算执行健康 ✓' : 'Within Budget ✓',
    }
  })()

  return (
    <div className="space-y-3.5">
      {/* Monthly Freight Budget Redline & Audit ROI Monitor */}
      {latest && (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-100 pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Target className="h-3.5 w-3.5 text-zinc-500" />
              <h2 className="text-xs font-semibold text-zinc-900">
                {isZh
                  ? `月度运费预算红线与审计救回监控 (${latest.month})`
                  : `Monthly Freight Budget Control & Audit ROI (${latest.month})`}
              </h2>
              {statusBadge && (
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}
                >
                  {statusBadge.text}
                </span>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600">
              <span>{isZh ? `月度预算上限 (${ccy})` : `Monthly Budget (${ccy})`}</span>
              <input
                type="number"
                min={0}
                step={ccy === 'CNY' ? 10000 : 1000}
                value={budgetInput}
                onChange={(e) => handleBudgetChange(e.target.value)}
                className="num-tabular w-28 rounded border border-zinc-200 bg-white px-2 py-1 font-mono text-xs font-semibold text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-zinc-200/80 bg-zinc-50/50 p-3">
              <p className="text-[11px] text-zinc-500">
                {isZh ? '货代原始请款执行率' : 'Gross Invoiced vs. Budget'}
              </p>
              <p
                className={`num-tabular mt-1 font-mono text-sm font-semibold ${
                  latest.invoicedUtilizationPct > 100 ? 'text-red-700' : 'text-zinc-900'
                }`}
              >
                {formatMoney(latest.invoicedMinor, ccy)}
                {budgetReport.monthlyBudgetMinor > 0 && (
                  <span className="ml-1.5 text-xs">({latest.invoicedUtilizationPct}%)</span>
                )}
              </p>
              {budgetReport.monthlyBudgetMinor > 0 && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-200">
                  <div
                    className={`h-full rounded-full ${
                      latest.invoicedUtilizationPct > 100 ? 'bg-red-600' : 'bg-zinc-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.round(latest.invoicedUtilizationPct))}%` }}
                  />
                </div>
              )}
            </div>

            <div className="rounded-md border border-zinc-200/80 bg-zinc-50/50 p-3">
              <p className="text-[11px] text-zinc-500">
                {isZh ? '审定应付执行率 (核减后)' : 'Audited Payable vs. Budget'}
              </p>
              <p
                className={`num-tabular mt-1 font-mono text-sm font-semibold ${
                  latest.auditedUtilizationPct > 100 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {formatMoney(latest.auditedPayableMinor, ccy)}
                {budgetReport.monthlyBudgetMinor > 0 && (
                  <span className="ml-1.5 text-xs">({latest.auditedUtilizationPct}%)</span>
                )}
              </p>
              {budgetReport.monthlyBudgetMinor > 0 && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-200">
                  <div
                    className={`h-full rounded-full ${
                      latest.auditedUtilizationPct > 100 ? 'bg-red-600' : 'bg-emerald-600'
                    }`}
                    style={{ width: `${Math.min(100, Math.round(latest.auditedUtilizationPct))}%` }}
                  />
                </div>
              )}
            </div>

            <div className="rounded-md border border-zinc-200/80 bg-zinc-50/50 p-3">
              <p className="text-[11px] text-zinc-500">
                {isZh ? '年化运费与审计年化节支预估' : 'Annualized Run-Rate & Savings'}
              </p>
              <p className="num-tabular mt-1 font-mono text-sm font-semibold text-zinc-950">
                {formatMoney(budgetReport.annualizedAuditedMinor, ccy)}
                <span className="ml-1 text-[10px] font-normal text-zinc-400">
                  /{isZh ? '年' : 'yr'}
                </span>
              </p>
              <p className="num-tabular mt-0.5 font-mono text-[11px] font-medium text-emerald-700">
                {isZh ? '预计年化省下 ' : 'Annualized savings '}
                {formatMoney(budgetReport.annualizedAuditSavingsMinor, ccy)}
              </p>
            </div>
          </div>
        </section>
      )}

      <section className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
        {/* Left: R1-R20 Rule Savings Attribution Pareto */}
        <div className="rounded-lg border border-zinc-200 bg-white p-4 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
            <div className="flex items-center gap-1.5">
              <PieChart className="h-3.5 w-3.5 text-zinc-500" />
              <h2 className="text-xs font-semibold text-zinc-900">
                {isZh
                  ? `R1–R20 规则核减金额贡献榜 (${analytics.primaryCurrency})`
                  : `R1–R20 Rule Savings Attribution (${analytics.primaryCurrency})`}
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400">
              <ShieldCheck className="h-3 w-3" />
              {analytics.evidenceStamp.shortCode}
            </span>
          </div>

          {topRules.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">
              {isZh ? '暂无可归因的硬性核减记录' : 'No hard rule deductions recorded yet'}
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {topRules.map((r) => {
                const widthPct = Math.max(
                  8,
                  Math.round((r.totalDisputedMinor / maxRuleMinor) * 100),
                )
                return (
                  <div key={r.ruleId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-zinc-950 px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                          {r.ruleCode}
                        </span>
                        <span className="font-medium text-zinc-800">
                          {isZh ? r.nameZh : r.nameEn}
                        </span>
                        <span className="text-[10px] text-zinc-400">
                          ({r.hitCount} {isZh ? '次' : 'hits'})
                        </span>
                      </div>
                      <div className="num-tabular flex items-center gap-2 font-mono text-[11px]">
                        <span className="font-semibold text-red-700">
                          {formatMoney(r.totalDisputedMinor, r.currency)}
                        </span>
                        <span className="w-11 text-right text-zinc-500">{r.sharePct}%</span>
                      </div>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                      <div
                        className="h-full rounded-full bg-zinc-900 transition-all"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Right: Per-Lane & Transport-Mode Normalized Unit Cost Benchmarks */}
        <div className="rounded-lg border border-zinc-200 bg-white p-4 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
            <div className="flex items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 text-zinc-500" />
              <h2 className="text-xs font-semibold text-zinc-900">
                {isZh
                  ? '航线与运输形态审定单位成本基准 (/柜 · /方 · /公斤)'
                  : 'Normalized Unit Freight Benchmarks by Lane & Mode'}
              </h2>
            </div>
            <span className="text-[10px] text-zinc-400">
              {isZh ? '按审定应付折算' : 'Audited payable basis'}
            </span>
          </div>

          {topLanes.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">
              {isZh ? '暂无航线单位成本样本' : 'No lane unit-cost samples yet'}
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-zinc-100 text-[10px] font-semibold uppercase text-zinc-500">
                    <th className="py-1.5 pr-2">{isZh ? '航线 / 形态' : 'Lane / Mode'}</th>
                    <th className="px-2 py-1.5 text-right">{isZh ? '票数' : 'N'}</th>
                    <th className="px-2 py-1.5 text-right">{isZh ? '中位数成本' : 'Median'}</th>
                    <th className="px-2 py-1.5 text-right">{isZh ? '区间 (低–高)' : 'Range'}</th>
                    <th className="py-1.5 pl-2 text-right">{isZh ? '偏高异常' : 'Outliers'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {topLanes.map((l) => (
                    <tr key={l.laneKey} className="hover:bg-zinc-50/70">
                      <td className="py-2 pr-2">
                        <div className="font-mono font-semibold text-zinc-900">
                          {l.originPortCode} → {l.destinationRegion}
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {l.transportMode} · {l.equipmentLabel} ({l.unitLabel})
                        </div>
                      </td>
                      <td className="num-tabular px-2 py-2 text-right font-mono text-zinc-600">
                        {l.shipmentCount}
                      </td>
                      <td className="num-tabular whitespace-nowrap px-2 py-2 text-right font-mono font-semibold text-zinc-950">
                        {formatMoney(l.medianUnitCostMinor, l.currency)}
                        <span className="text-[10px] font-normal text-zinc-400">{l.unitLabel}</span>
                      </td>
                      <td className="num-tabular whitespace-nowrap px-2 py-2 text-right font-mono text-[10px] text-zinc-500">
                        {formatMoney(l.minUnitCostMinor, l.currency)} –{' '}
                        {formatMoney(l.maxUnitCostMinor, l.currency)}
                      </td>
                      <td className="num-tabular py-2 pl-2 text-right">
                        {l.outlierCount > 0 ? (
                          <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                            {l.outlierCount} {isZh ? '票 ≥+20%' : '≥+20%'}
                          </span>
                        ) : (
                          <span className="text-[10px] text-emerald-700">✓</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
