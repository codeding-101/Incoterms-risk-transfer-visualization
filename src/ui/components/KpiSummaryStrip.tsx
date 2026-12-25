import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  Calculator,
  ChevronDown,
  ChevronUp,
  Info,
  TrendingDown,
} from 'lucide-react'
import type { AuditReport, ShipmentContext } from '@/domain/audit/types'
import { computeLandedCostAllocation } from '@/domain/audit/landedCost'
import { formatMoney } from '@/domain/primitives/money'
import { UI_TEXT, type Locale } from '../i18n'

interface KpiSummaryStripProps {
  locale: Locale
  report: AuditReport
  shipment?: ShipmentContext
}

export function KpiSummaryStrip({ locale, report, shipment }: KpiSummaryStripProps) {
  const t = UI_TEXT[locale]
  const ccy = report.settlementCurrency
  const [showAllocator, setShowAllocator] = useState(false)
  const [cargoValue, setCargoValue] = useState<string>('500000')
  const [unitCount, setUnitCount] = useState<string>('1000')

  const savingPct =
    report.totalBilledMinor > 0
      ? ((report.totalHardDisputedMinor / report.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const allocation = useMemo(
    () =>
      computeLandedCostAllocation({
        currency: ccy,
        totalBilledMinor: report.totalBilledMinor,
        auditedPayableMinor: report.auditedPayableMinor,
        cargoValueMajor: Number(cargoValue) || undefined,
        unitCount: Number(unitCount) || undefined,
        volumeCbm: shipment?.volumeCbm,
        grossWeightKg: shipment?.actualGrossWeightKg,
      }),
    [ccy, report.totalBilledMinor, report.auditedPayableMinor, cargoValue, unitCount, shipment?.volumeCbm, shipment?.actualGrossWeightKg],
  )

  return (
    <div className="space-y-3">
      <section
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Audit KPI Summary"
      >
      {/* 1. Total Invoiced */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <p className="text-xs font-medium text-slate-500">{t.kpiTotalBilled}</p>
        <p className="num-tabular mt-1.5 text-2xl font-bold tracking-tight text-slate-900">
          {formatMoney(report.totalBilledMinor, ccy)}
        </p>
        <p className="mt-1 text-xs text-slate-400">
          {report.lineSummaries.length}{' '}
          {locale === 'zh' ? '条账单费用明细' : 'invoice line items'}
        </p>
      </div>

      {/* 2. Hard Disputable Savings */}
      <div
        className={`rounded-xl border p-4 shadow-2xs ${
          report.totalHardDisputedMinor > 0
            ? 'border-rose-200 bg-rose-50/70'
            : 'border-emerald-200 bg-emerald-50/60'
        }`}
      >
        <div className="flex items-center justify-between">
          <p
            className={`text-xs font-semibold ${
              report.totalHardDisputedMinor > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {t.kpiHardDisputed}
          </p>
          {report.totalHardDisputedMinor > 0 && (
            <span className="num-tabular inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
              <TrendingDown className="h-3 w-3" />-{savingPct}%
            </span>
          )}
        </div>
        <p
          className={`num-tabular mt-1.5 text-2xl font-bold tracking-tight ${
            report.totalHardDisputedMinor > 0 ? 'text-rose-700' : 'text-emerald-700'
          }`}
        >
          {formatMoney(report.totalHardDisputedMinor, ccy)}
        </p>
        <p className="mt-1 text-xs text-slate-600">
          {report.totalAdvisoryDisputedMinor > 0
            ? `${t.kpiAdvisoryHint} +${formatMoney(report.totalAdvisoryDisputedMinor, ccy)}`
            : locale === 'zh'
              ? '已对同行多重规则自动去重封顶'
              : 'Deduplicated & capped per line item'}
        </p>
      </div>

      {/* 3. Audited Payable + Collapsible Landed Cost Allocator Toggle */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
        <div className="flex items-center justify-between gap-1">
          <p className="text-xs font-semibold text-teal-800">{t.kpiAuditedPayable}</p>
          <button
            type="button"
            onClick={() => setShowAllocator((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-teal-200 bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 hover:bg-teal-100"
          >
            <Calculator className="h-3 w-3" />
            {locale === 'zh' ? '单件/毛利分摊' : 'Unit Cost'}
            {showAllocator ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>
        <p className="num-tabular mt-1.5 text-2xl font-bold tracking-tight text-teal-900">
          {formatMoney(report.auditedPayableMinor, ccy)}
        </p>
        <p className="mt-1 text-xs text-teal-700/80">
          {locale === 'zh'
            ? '实列总额 − 确定性可核减额'
            : 'Total invoiced − hard disputable'}
        </p>
      </div>

      {/* 4. Findings Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <p className="text-xs font-medium text-slate-500">{t.kpiFindings}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="num-tabular inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-xs font-bold text-rose-700">
            <AlertOctagon className="h-3.5 w-3.5" />
            {report.counts.error}
          </span>
          <span className="num-tabular inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" />
            {report.counts.warning}
          </span>
          <span className="num-tabular inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-bold text-sky-700">
            <Info className="h-3.5 w-3.5" />
            {report.counts.advisory}
          </span>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          {locale === 'zh'
            ? '红 = 硬性异常 · 黄 = 风险预警 · 蓝 = 市场参考'
            : 'Red = Error · Amber = Warning · Blue = Advisory'}
        </p>
      </div>
    </section>

      {/* Collapsible Landed Freight Cost Per-Unit & Gross Margin Guard Drawer */}
      {showAllocator && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-teal-200 bg-white px-4 py-3 text-xs shadow-2xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-bold text-teal-900">
              <Calculator className="h-4 w-4 text-teal-600" />
              {locale === 'zh' ? '单位落地运费与毛利保护测算' : 'Landed Cost & Margin Guard'}
            </span>
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>{locale === 'zh' ? `本票货值 (${ccy})` : `Cargo Value (${ccy})`}</span>
              <input
                type="number"
                min={0}
                step="1000"
                value={cargoValue}
                onChange={(e) => setCargoValue(e.target.value)}
                className="num-tabular w-28 rounded-md border border-slate-200 px-2 py-1 font-semibold text-slate-900"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>{locale === 'zh' ? '发货件数 / 箱数' : 'Units / Ctns'}</span>
              <input
                type="number"
                min={1}
                step="1"
                value={unitCount}
                onChange={(e) => setUnitCount(e.target.value)}
                className="num-tabular w-20 rounded-md border border-slate-200 px-2 py-1 font-semibold text-slate-900"
              />
            </label>
          </div>

          <div className="num-tabular flex flex-wrap items-center gap-4">
            {allocation.costPerUnitAfterMinor !== null && (
              <div>
                <span className="text-[11px] text-slate-500">
                  {locale === 'zh' ? '单件落地运费（审定）' : 'Audited / Unit'}
                </span>
                <p className="font-bold text-slate-900">
                  {formatMoney(allocation.costPerUnitAfterMinor, ccy)}
                  {allocation.savingPerUnitMinor !== null && allocation.savingPerUnitMinor > 0 && (
                    <span className="ml-1 text-[11px] font-semibold text-emerald-700">
                      (省 {formatMoney(allocation.savingPerUnitMinor, ccy)})
                    </span>
                  )}
                </p>
              </div>
            )}

            {allocation.costPerCbmAfterMinor !== null && (
              <div>
                <span className="text-[11px] text-slate-500">
                  {locale === 'zh' ? '单方运费 (/CBM)' : 'Per CBM'}
                </span>
                <p className="font-bold text-slate-900">
                  {formatMoney(allocation.costPerCbmAfterMinor, ccy)}
                </p>
              </div>
            )}

            {allocation.costPerKgAfterMinor !== null && (
              <div>
                <span className="text-[11px] text-slate-500">
                  {locale === 'zh' ? '单公斤运费 (/KG)' : 'Per KG'}
                </span>
                <p className="font-bold text-slate-900">
                  {formatMoney(allocation.costPerKgAfterMinor, ccy)}
                </p>
              </div>
            )}

            {allocation.freightToValueBeforePct !== null &&
              allocation.freightToValueAfterPct !== null && (
                <div>
                  <span className="text-[11px] text-slate-500">
                    {locale === 'zh' ? '运费占货值比' : 'Freight / Value'}
                  </span>
                  <p className="font-bold text-slate-900">
                    {allocation.freightToValueBeforePct}% →{' '}
                    <span className="text-teal-700">{allocation.freightToValueAfterPct}%</span>
                  </p>
                </div>
              )}

            {allocation.grossMarginProtectedPct !== null &&
              allocation.grossMarginProtectedPct > 0 && (
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">
                  {locale === 'zh' ? '审计保住毛利率 +' : 'Margin Protected +'}
                  {allocation.grossMarginProtectedPct}%
                </span>
              )}
          </div>
        </section>
      )}
    </div>
  )
}
