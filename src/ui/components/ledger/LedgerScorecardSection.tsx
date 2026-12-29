import { Award, BarChart3, FileText, TrendingUp } from 'lucide-react'
import type { SpendIntelligenceReport } from '@/domain/analytics/spendIntelligence'
import { formatMoney } from '@/domain/primitives/money'
import type { ForwarderGrade, LedgerAnalytics } from '@/storage/auditLedger'
import { CATEGORY_LABELS, type Locale } from '../../i18n'

function getGradeBadgeClass(grade: ForwarderGrade): string {
  if (grade === 'A+' || grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (grade === 'B') return 'border-zinc-200 bg-zinc-50 text-zinc-700'
  if (grade === 'C') return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-red-200 bg-red-50 text-red-700'
}

interface LedgerScorecardSectionProps {
  locale: Locale
  analytics: LedgerAnalytics
  spendIntel: SpendIntelligenceReport
}

export function LedgerScorecardSection({
  locale,
  analytics,
  spendIntel,
}: LedgerScorecardSectionProps) {
  const maxCategoryCount = Math.max(1, ...analytics.categoryBreakdown.map((c) => c.count))

  return (
    <>
      <section className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <Award className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh'
                ? '货代合规评分卡（0–100 评级 · 按币种分列）'
                : 'Forwarder Compliance Scorecard (0–100 Grade · by Currency)'}
            </h2>
            <span className="text-[11px] text-zinc-400">
              {locale === 'zh'
                ? '综合多收率、零异常率与异常密度'
                : 'Weighted by overbill %, clean rate & errors'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[580px] border-collapse text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] text-zinc-500">
                <tr>
                  <th className="px-4 py-2 font-medium">
                    {locale === 'zh' ? '货代 / 高频异常项' : 'Forwarder / Top Issues'}
                  </th>
                  <th className="px-2.5 py-2 text-center font-medium">
                    {locale === 'zh' ? '合规评级' : 'Grade'}
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    {locale === 'zh' ? '票数 / 正常率' : 'Audits / Clean'}
                  </th>
                  <th className="px-2.5 py-2 text-right font-medium">
                    {locale === 'zh' ? '主张核减 / 实收追回' : 'Claimed / Realized'}
                  </th>
                  <th className="px-4 py-2 text-right font-medium">
                    {locale === 'zh' ? '多收率' : 'Overbill %'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {analytics.forwarderStats.map((stat) => (
                  <tr
                    key={`${stat.forwarderName}-${stat.currency}`}
                    className="bg-white hover:bg-zinc-50/60"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-zinc-900">{stat.forwarderName}</div>
                      {stat.topCategories.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {stat.topCategories.map((cat) => (
                            <span
                              key={cat}
                              className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600"
                            >
                              {CATEGORY_LABELS[locale][cat]}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-center">
                      <span
                        className={`num-tabular inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${getGradeBadgeClass(stat.grade)}`}
                      >
                        {stat.grade} · {stat.integrityScore}
                      </span>
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2.5 text-right text-zinc-700">
                      {stat.auditCount}
                      <span className="ml-1 text-[10px] text-zinc-400">({stat.cleanRatePct}%)</span>
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2.5 text-right">
                      <div className="font-semibold text-red-700">
                        {formatMoney(stat.totalSavedMinor, stat.currency)}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {stat.recoveryRatePct !== null
                          ? `${locale === 'zh' ? '实收 ' : 'Rec. '}${formatMoney(stat.realizedRecoveredMinor, stat.currency)} (${stat.recoveryRatePct}%)`
                          : `/ ${formatMoney(stat.totalBilledMinor, stat.currency)}`}
                      </div>
                    </td>
                    <td className="num-tabular whitespace-nowrap px-4 py-2.5 text-right">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                          stat.overchargeRatePct >= 20
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : stat.overchargeRatePct > 0
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                        }`}
                      >
                        {stat.overchargeRatePct}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-col gap-3.5 lg:col-span-5">
          <div className="rounded-lg border border-zinc-200 bg-white p-4">
            <div className="flex items-center gap-1.5 border-b border-zinc-100 pb-2.5">
              <BarChart3 className="h-3.5 w-3.5 text-zinc-500" />
              <h2 className="text-xs font-semibold text-zinc-900">
                {locale === 'zh' ? '高频异常科目分布' : 'Recurring Discrepancy Categories'}
              </h2>
            </div>

            {analytics.categoryBreakdown.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-400">
                {locale === 'zh' ? '暂无异常分布数据' : 'No discrepancy categories recorded'}
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {analytics.categoryBreakdown.slice(0, 6).map(({ category, count }) => {
                  const widthPct = Math.max(8, Math.round((count / maxCategoryCount) * 100))
                  return (
                    <div key={category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-700">
                          {CATEGORY_LABELS[locale][category]}
                        </span>
                        <span className="num-tabular font-semibold text-zinc-900">
                          {count} {locale === 'zh' ? '次' : 'hits'}
                        </span>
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

          {analytics.monthlyTrend.length > 0 && (
            <div className="rounded-lg border border-zinc-200 bg-white p-4">
              <div className="flex items-center gap-1.5 border-b border-zinc-100 pb-2.5">
                <TrendingUp className="h-3.5 w-3.5 text-zinc-500" />
                <h2 className="text-xs font-semibold text-zinc-900">
                  {locale === 'zh' ? '月度核减追回趋势' : 'Monthly Recovery Trend'}
                </h2>
              </div>
              <div className="mt-3 space-y-2.5">
                {analytics.monthlyTrend.slice(-6).map((pt) => {
                  const ratio =
                    pt.billedMinor > 0
                      ? Math.min(100, Math.round((pt.savedMinor / pt.billedMinor) * 100))
                      : 0
                  return (
                    <div key={`${pt.month}-${pt.currency}`} className="space-y-1">
                      <div className="num-tabular flex items-center justify-between text-[11px]">
                        <span className="font-mono font-medium text-zinc-700">
                          {pt.month} · {pt.currency} ({pt.auditCount}
                          {locale === 'zh' ? '票' : ''})
                        </span>
                        <span className="font-semibold text-zinc-900">
                          {locale === 'zh' ? '核减 ' : 'Saved '}
                          {formatMoney(pt.savedMinor, pt.currency)} ({ratio}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className="h-full rounded-full bg-zinc-700 transition-all"
                          style={{ width: `${Math.max(ratio, pt.savedMinor > 0 ? 6 : 0)}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {spendIntel.chargeCreepTrends.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <FileText className="h-3.5 w-3.5 text-zinc-500" />
              <h2 className="text-xs font-semibold text-zinc-900">
                {locale === 'zh'
                  ? '同航线历史单价漂移追踪 (R16 Rate Creep)'
                  : 'Historical Lane Unit-Price Drift (R16 Rate Creep)'}
              </h2>
              {spendIntel.spikingChargeCount > 0 && (
                <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-700">
                  {locale === 'zh'
                    ? `${spendIntel.spikingChargeCount} 项涨幅 ≥15%`
                    : `${spendIntel.spikingChargeCount} spiking ≥15%`}
                </span>
              )}
            </div>
            <span className="text-[11px] text-zinc-400">
              {locale === 'zh'
                ? '基于本机已归档多票同港口/同柜型单价自动追踪'
                : 'Auto-tracked across multi-shipment local ledger history'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                  <th className="px-4 py-2">{locale === 'zh' ? '费用科目' : 'Charge'}</th>
                  <th className="px-3 py-2">{locale === 'zh' ? '港口 / 形态' : 'Port / Equip'}</th>
                  <th className="px-3 py-2 text-right">{locale === 'zh' ? '样本票数' : 'Shipments'}</th>
                  <th className="px-3 py-2 text-right">{locale === 'zh' ? '早期单价' : 'First Rate'}</th>
                  <th className="px-3 py-2 text-right">{locale === 'zh' ? '中位数' : 'Median'}</th>
                  <th className="px-3 py-2 text-right">{locale === 'zh' ? '最新单价' : 'Latest Rate'}</th>
                  <th className="px-4 py-2 text-right">{locale === 'zh' ? '漂移幅度' : 'Drift'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {spendIntel.chargeCreepTrends.slice(0, 8).map((t) => (
                  <tr key={t.key} className="hover:bg-zinc-50/60">
                    <td className="px-4 py-2 font-medium text-zinc-900">
                      {locale === 'zh' ? t.labelZh : t.labelEn}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-zinc-600">
                      {t.originPortCode} · {t.equipmentLabel}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                      {t.shipmentCount}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                      {formatMoney(t.firstUnitPriceMinor, t.currency)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-3 py-2 text-right text-zinc-600">
                      {formatMoney(t.medianUnitPriceMinor, t.currency)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-3 py-2 text-right font-semibold text-zinc-900">
                      {formatMoney(t.latestUnitPriceMinor, t.currency)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-4 py-2 text-right">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          t.status === 'spiking'
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : t.status === 'rising'
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : t.status === 'declining'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                        }`}
                      >
                        {t.driftPct > 0 ? `+${t.driftPct}%` : `${t.driftPct}%`}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
