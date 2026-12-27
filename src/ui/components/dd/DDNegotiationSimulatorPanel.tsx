import { useMemo, useState } from 'react'
import { Check, Copy, Scale, ShieldCheck, TrendingDown } from 'lucide-react'
import type { DDTariffTemplate, RulesPack } from '@/rules/types'
import { DEFAULT_RULES_PACK } from '@/rules'
import type { DDCalculationInput } from '@/domain/dd/ddCalculator'
import {
  buildNegotiationBriefText,
  compareTwoCarrierOffers,
  simulateFreeTimeNegotiation,
  type FreeTimeExtensionTarget,
} from '@/domain/dd/ddNegotiationSimulator'
import { buildDDInputFromTemplate } from '@/domain/dd/ddTemplates'
import { formatMoney } from '@/domain/primitives/money'
import type { Locale } from '../../i18n'

interface DDNegotiationSimulatorPanelProps {
  locale: Locale
  baseInput: DDCalculationInput
  activeTemplateName?: string
  rulesPack?: RulesPack
}

export function DDNegotiationSimulatorPanel({
  locale,
  baseInput,
  activeTemplateName,
  rulesPack = DEFAULT_RULES_PACK,
}: DDNegotiationSimulatorPanelProps) {
  const isZh = locale === 'zh'
  const ccy = baseInput.currency

  const [extensionTarget, setExtensionTarget] = useState<FreeTimeExtensionTarget>('demurrage')
  const [demurrageSplitPct, setDemurrageSplitPct] = useState<number>(55)
  const [premiumInput, setPremiumInput] = useState<string>('250')
  const [copied, setCopied] = useState(false)

  // Alternative carrier template comparison (filtered to same currency so spreads are exact)
  const sameCurrencyTemplates = useMemo<DDTariffTemplate[]>(
    () => rulesPack.ddTariffs.templates.filter((t) => t.currency === ccy),
    [rulesPack.ddTariffs.templates, ccy],
  )
  const [altTemplateId, setAltTemplateId] = useState<string>(
    () => sameCurrencyTemplates[1]?.id ?? sameCurrencyTemplates[0]?.id ?? '',
  )
  const [spreadInput, setSpreadInput] = useState<string>('200')

  const premiumMajor = Math.max(0, Number(premiumInput) || 0)

  const sim = useMemo(
    () =>
      simulateFreeTimeNegotiation({
        baseInput,
        demurrageSplitPct,
        extensionTarget,
        oceanFreightPremiumPerCntrMajor: premiumMajor,
      }),
    [baseInput, demurrageSplitPct, extensionTarget, premiumMajor],
  )

  const altComparison = useMemo(() => {
    const tpl = sameCurrencyTemplates.find((t) => t.id === altTemplateId)
    if (!tpl) return null
    const altInput = buildDDInputFromTemplate(
      tpl,
      {
        dischargeDate: baseInput.dischargeDate,
        containerCount: baseInput.containerCount,
      },
      rulesPack,
    )
    return {
      template: tpl,
      result: compareTwoCarrierOffers({
        offerAInput: baseInput,
        offerBInput: altInput,
        freightSpreadBMinusAPerCntrMajor: Number(spreadInput) || 0,
        demurrageSplitPct,
      }),
    }
  }, [sameCurrencyTemplates, altTemplateId, baseInput, rulesPack, spreadInput, demurrageSplitPct])

  const handleCopyBrief = async () => {
    const brief = buildNegotiationBriefText(
      sim,
      activeTemplateName || `${baseInput.mode.toUpperCase()} (${ccy})`,
      locale,
    )
    try {
      await navigator.clipboard.writeText(brief)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <div className="space-y-3.5" aria-label="D&D Free-Time Negotiation Simulator">
      {/* Controls & Parameters Bar */}
      <section className="rounded-lg border border-zinc-200 bg-white p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-100 pb-3">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-zinc-600" />
            <div>
              <h2 className="text-xs font-semibold text-zinc-950">
                {isZh
                  ? '船东免箱期 RFP 谈判与拥堵敏感性模拟器'
                  : 'Carrier Free-Time RFP Negotiation & Dwell Sensitivity Simulator'}
              </h2>
              <p className="text-[11px] text-zinc-500">
                {isZh
                  ? '量化「多谈 +3/+5/+7 天免箱期」在港口拥堵或海关查验时的真实美金价值，辅助海运年度合约定标。'
                  : 'Quantifies the exact dollar value of negotiating +3/+5/+7 extra free days under congestion or customs exams.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyBrief()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied
              ? isZh
                ? '已复制谈判测算摘要'
                : 'Copied RFP Brief'
              : isZh
                ? '复制《RFP 谈判测算摘要》'
                : 'Copy RFP Brief'}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4">
          {baseInput.mode === 'separate' && (
            <label className="inline-flex items-center gap-1.5 text-zinc-600">
              <span className="text-[11px] font-medium">
                {isZh ? '争取延长标的' : 'Extension Target'}
              </span>
              <select
                value={extensionTarget}
                onChange={(e) => setExtensionTarget(e.target.value as FreeTimeExtensionTarget)}
                className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
              >
                <option value="demurrage">
                  {isZh ? '仅延长滞港 (Demurrage)' : 'Demurrage Only'}
                </option>
                <option value="detention">
                  {isZh ? '仅延长滞箱 (Detention)' : 'Detention Only'}
                </option>
                <option value="both">
                  {isZh ? '滞港与滞箱同步延长' : 'Both Dem + Det'}
                </option>
              </select>
            </label>
          )}

          <label className="inline-flex items-center gap-1.5 text-zinc-600">
            <span className="text-[11px] font-medium">
              {isZh ? '滞港时长占比' : 'Port Dwell Share'}
            </span>
            <select
              value={demurrageSplitPct}
              onChange={(e) => setDemurrageSplitPct(Number(e.target.value))}
              className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            >
              <option value={55}>{isZh ? '55% 港口 / 45% 还空（均衡）' : '55% Port / 45% Return'}</option>
              <option value={70}>{isZh ? '70% 港口 / 30% 还空（码头拥堵）' : '70% Port (Congestion)'}</option>
              <option value={40}>{isZh ? '40% 港口 / 60% 还空（仓库压柜）' : '40% Port (Warehouse Hold)'}</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-zinc-600">
            <span className="text-[11px] font-medium">
              {isZh ? `换取免箱期海运费溢价 (${ccy}/柜)` : `Ocean Premium (${ccy}/cntr)`}
            </span>
            <input
              type="number"
              min={0}
              step="50"
              value={premiumInput}
              onChange={(e) => setPremiumInput(e.target.value)}
              className="num-tabular w-24 rounded-md border border-zinc-200 px-2 py-1 font-mono text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </label>
        </div>
      </section>

      {/* 3-Column Extension ROI Summary Cards */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {sim.extensionSummaries.map((s) => (
          <div
            key={s.extraFreeDays}
            className="rounded-lg border border-zinc-200 bg-white p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded border border-zinc-900 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                +{s.extraFreeDays} {isZh ? '天免箱期' : 'Free Days'}
              </span>
              {s.breakEvenDwellDays !== null ? (
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                  {isZh
                    ? `总滞留 ≥${s.breakEvenDwellDays} 天回本`
                    : `Break-even @ ${s.breakEvenDwellDays}d`}
                </span>
              ) : (
                <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] text-zinc-500">
                  {isZh ? '当前溢价未回本' : 'Above break-even'}
                </span>
              )}
            </div>

            <div className="mt-3">
              <p className="text-[10px] text-zinc-500">
                {isZh ? '每多谈 1 天免箱期峰值价值（单柜）' : 'Peak Value / Extra Free Day / Cntr'}
              </p>
              <p className="num-tabular mt-0.5 text-xl font-bold tracking-tight text-zinc-950">
                {formatMoney(s.peakValuePerFreeDayPerCntrMinor, ccy)}
                <span className="ml-1 text-xs font-normal text-zinc-400">
                  /{isZh ? '天·柜' : 'd·cntr'}
                </span>
              </p>
            </div>

            <p className="num-tabular mt-2 flex items-center gap-1 text-[11px] text-emerald-700">
              <TrendingDown className="h-3.5 w-3.5" />
              {isZh
                ? `18 天拥堵最高可省 ${formatMoney(s.maxSavingsMinor, ccy)}（${sim.containerCount} 柜）`
                : `Up to ${formatMoney(s.maxSavingsMinor, ccy)} saved at 18d (${sim.containerCount} cntr)`}
            </p>
          </div>
        ))}
      </section>

      {/* Dwell Sensitivity Matrix Table */}
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5">
          <h3 className="text-xs font-semibold text-zinc-950">
            {isZh
              ? `不同滞留天数下的 D&D 成本敏感性矩阵（${sim.containerCount} 柜 · ${ccy}）`
              : `D&D Dwell-Time Sensitivity Matrix (${sim.containerCount} cntr · ${ccy})`}
          </h3>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-500">
            <ShieldCheck className="h-3 w-3" />
            SHA-256: {sim.evidenceStamp.shortCode}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50 text-[10px] font-semibold uppercase text-zinc-500">
                <th className="px-4 py-2">{isZh ? '总滞留天数 (港+箱)' : 'Total Dwell (Dem+Det)'}</th>
                <th className="px-3 py-2 text-right">{isZh ? '标准免箱 (+0天)' : 'Base (+0d)'}</th>
                {sim.extraFreeDaysList
                  .filter((d) => d > 0)
                  .map((d) => (
                    <th key={d} className="px-3 py-2 text-right">
                      {isZh ? `+${d} 天免箱 (省)` : `+${d}d Free (Save)`}
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {sim.rows.map((row) => (
                <tr key={row.totalDwellDays} className="hover:bg-zinc-50/70">
                  <td className="whitespace-nowrap px-4 py-2 font-mono font-medium text-zinc-900">
                    {row.totalDwellDays}d{' '}
                    <span className="text-[10px] font-normal text-zinc-400">
                      ({row.demurrageDaysSpan}d + {row.detentionDaysSpan}d)
                    </span>
                  </td>
                  <td className="num-tabular whitespace-nowrap px-3 py-2 text-right font-semibold text-zinc-900">
                    {formatMoney(row.baseCostMinor, ccy)}
                  </td>
                  {row.extensions
                    .filter((e) => e.extraFreeDays > 0)
                    .map((ext) => (
                      <td key={ext.extraFreeDays} className="num-tabular whitespace-nowrap px-3 py-2 text-right">
                        <span className="font-medium text-zinc-800">
                          {formatMoney(ext.ddCostMinor, ccy)}
                        </span>
                        {ext.savingsVsBaseMinor > 0 && (
                          <span
                            className={`ml-1.5 rounded px-1 py-0.5 font-mono text-[10px] font-semibold ${
                              ext.netBenefitAfterPremiumMinor >= 0
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-zinc-100 text-zinc-500'
                            }`}
                          >
                            −{formatMoney(ext.savingsVsBaseMinor, ccy)}
                          </span>
                        )}
                      </td>
                    ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-Carrier Offer A vs Offer B Comparator */}
      {altComparison && sameCurrencyTemplates.length >= 2 && (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
            <h3 className="font-semibold text-zinc-950">
              {isZh
                ? '竞品船东方案 PK（方案 A 当前模板 vs 方案 B 备选模板）'
                : 'Carrier Offer PK (Offer A Current vs. Offer B Alternative)'}
            </h3>
            {altComparison.result.crossOverDwellDay !== null ? (
              <span className="rounded border border-zinc-900 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                {isZh
                  ? `盈亏平衡点：总滞留 ≥ ${altComparison.result.crossOverDwellDay} 天时方案 B 更划算`
                  : `Cross-over: Offer B wins at ≥ ${altComparison.result.crossOverDwellDay}d dwell`}
              </span>
            ) : (
              <span className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] text-zinc-600">
                {isZh ? '全模拟周期内方案 A 保持综合成本领先' : 'Offer A leads across all simulated dwells'}
              </span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-zinc-600">
              <span className="text-[11px]">{isZh ? '方案 B 费率模板' : 'Offer B Template'}</span>
              <select
                value={altTemplateId}
                onChange={(e) => setAltTemplateId(e.target.value)}
                className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-900"
              >
                {sameCurrencyTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.carrier} · {isZh ? t.portNameZh : t.portNameEn} ({t.mode})
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-zinc-600">
              <span className="text-[11px]">
                {isZh ? `方案 B 海运费价差 (B − A, ${ccy}/柜)` : `Ocean Spread B − A (${ccy}/cntr)`}
              </span>
              <input
                type="number"
                step="50"
                value={spreadInput}
                onChange={(e) => setSpreadInput(e.target.value)}
                className="num-tabular w-24 rounded-md border border-zinc-200 px-2 py-1 font-mono text-xs font-medium text-zinc-900"
              />
            </label>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {altComparison.result.rows.map((r) => (
              <div
                key={r.totalDwellDays}
                className={`rounded-md border px-2.5 py-2 text-center ${
                  r.winner === 'B'
                    ? 'border-emerald-200 bg-emerald-50/50'
                    : 'border-zinc-200 bg-zinc-50/50'
                }`}
              >
                <p className="font-mono text-[10px] font-semibold text-zinc-600">
                  {r.totalDwellDays}d
                </p>
                <p className="mt-0.5 text-[11px] font-bold text-zinc-950">
                  {r.winner === 'B'
                    ? isZh
                      ? '方案 B 胜'
                      : 'Offer B'
                    : r.winner === 'A'
                      ? isZh
                        ? '方案 A 胜'
                        : 'Offer A'
                      : isZh
                        ? '持平'
                        : 'Tie'}
                </p>
                <p className="num-tabular mt-0.5 font-mono text-[10px] text-zinc-600">
                  {r.netAdvantageBMinor >= 0 ? '+' : '−'}
                  {formatMoney(Math.abs(r.netAdvantageBMinor), ccy)}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
