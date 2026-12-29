import { Suspense, lazy, useMemo, useState } from 'react'
import {
  Calculator,
  ChevronDown,
  ChevronUp,
  Coins,
  Landmark,
} from 'lucide-react'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { computeCurrencyBreakdown } from '@/domain/audit/currencyBreakdown'
import { computeLandedCostAllocation } from '@/domain/audit/landedCost'
import { formatMoney } from '@/domain/primitives/money'
import { UI_TEXT, type Locale } from '../i18n'

const CustomsValuationPanel = lazy(() =>
  import('./CustomsValuationPanel').then((m) => ({ default: m.CustomsValuationPanel })),
)
const SkuAllocationPanel = lazy(() =>
  import('./SkuAllocationPanel').then((m) => ({ default: m.SkuAllocationPanel })),
)

interface KpiSummaryStripProps {
  locale: Locale
  report: AuditReport
  shipment?: ShipmentContext
  billItems?: BillLineItem[]
  waivedCount?: number
  waivedAmountMinor?: number
}

export function KpiSummaryStrip({
  locale,
  report,
  shipment,
  billItems,
  waivedCount = 0,
  waivedAmountMinor = 0,
}: KpiSummaryStripProps) {
  const t = UI_TEXT[locale]
  const ccy = report.settlementCurrency
  const [showAllocator, setShowAllocator] = useState(false)
  const [allocTab, setAllocTab] = useState<'multi_sku' | 'single_sku'>('multi_sku')
  const [showCurrencySplit, setShowCurrencySplit] = useState(false)
  const [showCustomsPanel, setShowCustomsPanel] = useState(false)
  const [cargoValue, setCargoValue] = useState<string>('500000')
  const [unitCount, setUnitCount] = useState<string>('1000')

  const currencyBreakdown = useMemo(
    () => (shipment && billItems ? computeCurrencyBreakdown(shipment, billItems, report) : null),
    [shipment, billItems, report],
  )
  const canShowCurrencySplit = Boolean(
    currencyBreakdown &&
      (currencyBreakdown.isMultiCurrency || currencyBreakdown.totalFxMarkupLossMinor > 0),
  )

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
      {/* Unified 4-Column Swiss Financial Ledger Summary Bar (laser-aligned metric baselines) */}
      <section
        className="grid grid-cols-1 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0"
        aria-label="Audit KPI Summary"
      >
        {/* 1. Total Invoiced */}
        <div className="flex flex-col px-4 py-3.5">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="text-xs font-medium text-zinc-500">{t.kpiTotalBilled}</p>
            {currencyBreakdown && currencyBreakdown.isMultiCurrency && (
              <span className="font-mono text-[11px] text-zinc-400">
                {currencyBreakdown.rows.map((r) => r.currency).join(' / ')}
              </span>
            )}
          </div>
          <p className="num-tabular mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-950">
            {formatMoney(report.totalBilledMinor, ccy)}
          </p>
          <div className="mt-2.5 flex min-h-[24px] flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs text-zinc-400">
              {report.lineSummaries.length} {locale === 'zh' ? '项明细' : 'lines'}
            </span>
            {canShowCurrencySplit && (
              <button
                type="button"
                onClick={() => setShowCurrencySplit((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition ${
                  showCurrencySplit
                    ? 'border-zinc-950 bg-zinc-950 text-white'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950'
                }`}
              >
                <Coins className="h-3 w-3" />
                {locale === 'zh' ? '分币种/汇损' : 'FX Split'}
                {showCurrencySplit ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* 2. Disputable Reduction */}
        <div className="flex flex-col px-4 py-3.5">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="text-xs font-medium text-zinc-500">{t.kpiHardDisputed}</p>
            {report.totalHardDisputedMinor > 0 && (
              <span className="num-tabular rounded border border-red-200 bg-red-50 px-1.5 py-0.5 font-mono text-[11px] leading-none font-semibold text-red-700">
                −{savingPct}%
              </span>
            )}
          </div>
          <p
            className={`num-tabular mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.025em] ${
              report.totalHardDisputedMinor > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatMoney(report.totalHardDisputedMinor, ccy)}
          </p>
          <p className="mt-2.5 flex min-h-[24px] items-center truncate text-xs text-zinc-400">
            {waivedCount > 0
              ? locale === 'zh'
                ? `已认可放行 ${waivedCount} 项（调减 ${formatMoney(waivedAmountMinor, ccy)}）`
                : `${waivedCount} waived (${formatMoney(waivedAmountMinor, ccy)} adjusted)`
              : report.totalAdvisoryDisputedMinor > 0
                ? `${t.kpiAdvisoryHint} +${formatMoney(report.totalAdvisoryDisputedMinor, ccy)}`
                : locale === 'zh'
                  ? '同行多重异常已去重封顶'
                  : 'Deduplicated per line item'}
          </p>
        </div>

        {/* 3. Audited Payable */}
        <div className="flex flex-col px-4 py-3.5">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="text-xs font-medium text-zinc-500">{t.kpiAuditedPayable}</p>
            <span className="text-[11px] text-zinc-400">
              {locale === 'zh' ? '核减后应付' : 'Net payable'}
            </span>
          </div>
          <p className="num-tabular mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.025em] text-zinc-950">
            {formatMoney(report.auditedPayableMinor, ccy)}
          </p>
          <div className="mt-2.5 flex min-h-[24px] flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {shipment && billItems && (
                <button
                  type="button"
                  onClick={() => setShowCustomsPanel((v) => !v)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition ${
                    showCustomsPanel
                      ? 'border-zinc-950 bg-zinc-950 text-white'
                      : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950'
                  }`}
                >
                  <Landmark className="h-3 w-3" />
                  {locale === 'zh' ? '关务完税' : 'Customs'}
                  {showCustomsPanel ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAllocator((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition ${
                  showAllocator
                    ? 'border-zinc-950 bg-zinc-950 text-white'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950'
                }`}
              >
                <Calculator className="h-3 w-3" />
                {locale === 'zh' ? 'SKU分摊' : 'SKU Cost'}
                {showAllocator ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* 4. Findings Summary */}
        <div className="flex flex-col px-4 py-3.5">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="text-xs font-medium text-zinc-500">{t.kpiFindings}</p>
            <span className="font-mono text-[11px] text-zinc-400">R1–R20</span>
          </div>
          <div className="num-tabular mt-1.5 flex h-[26px] items-baseline gap-4 leading-none">
            <div className="leading-none">
              <span className="text-[26px] font-semibold leading-none tracking-tight text-red-700">
                {report.counts.error}
              </span>
              <span className="ml-1 text-xs text-zinc-500">
                {locale === 'zh' ? '硬性' : 'Err'}
              </span>
            </div>
            <div className="leading-none">
              <span className="text-[26px] font-semibold leading-none tracking-tight text-amber-700">
                {report.counts.warning}
              </span>
              <span className="ml-1 text-xs text-zinc-500">
                {locale === 'zh' ? '预警' : 'Warn'}
              </span>
            </div>
            <div className="leading-none">
              <span className="text-[26px] font-semibold leading-none tracking-tight text-zinc-600">
                {report.counts.advisory}
              </span>
              <span className="ml-1 text-xs text-zinc-500">
                {locale === 'zh' ? '参考' : 'Adv'}
              </span>
            </div>
          </div>
          <p className="mt-2.5 flex min-h-[24px] items-center text-xs text-zinc-400">
            {locale === 'zh' ? '20 项确定性规则实时校验' : '20 deterministic rules evaluated'}
          </p>
        </div>
      </section>

      {/* Collapsible Multi-Currency Wire Settlement & FX Exposure Drawer */}
      {showCurrencySplit && currencyBreakdown && (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
              <Coins className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh'
                ? '多币种原币应付拆解与汇差核算'
                : 'Multi-Currency Settlement & FX Exposure'}
            </span>
            {currencyBreakdown.totalFxMarkupLossMinor > 0 && (
              <span className="num-tabular rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800">
                {locale === 'zh'
                  ? `直接按原币付款可立避汇差 ${formatMoney(currencyBreakdown.totalFxMarkupLossMinor, ccy)}`
                  : `Direct original-currency settlement avoids ${formatMoney(currencyBreakdown.totalFxMarkupLossMinor, ccy)} FX markup`}
              </span>
            )}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {currencyBreakdown.rows.map((row) => (
              <div
                key={row.currency}
                className="rounded-md border border-zinc-200/90 bg-zinc-50/50 px-3 py-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-zinc-900">
                    {row.currency}{' '}
                    <span className="font-sans text-[10px] font-normal text-zinc-500">
                      ({row.lineCount} {locale === 'zh' ? '行' : 'lines'})
                    </span>
                  </span>
                  {row.currency !== ccy && (
                    <span className="num-tabular font-mono text-[10px] text-zinc-500">
                      FX {row.weightedBilledFxRate} / {row.benchmarkFxRate}
                    </span>
                  )}
                </div>
                <div className="num-tabular mt-1.5 flex items-baseline justify-between">
                  <span className="text-[11px] text-zinc-500">
                    {locale === 'zh' ? '原币实收 → 建议直付' : 'Orig Billed → Wire'}
                  </span>
                  <span className="font-semibold text-zinc-900">
                    {formatMoney(row.originalBilledMinor, row.currency)} →{' '}
                    <span className="text-zinc-950">
                      {formatMoney(row.suggestedOriginalPayableMinor, row.currency)}
                    </span>
                  </span>
                </div>
                <div className="num-tabular mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-zinc-500">
                    {locale === 'zh' ? `折合应付 (${ccy})` : `Payable (${ccy})`}
                  </span>
                  <span className="font-medium text-zinc-700">
                    {formatMoney(row.settlementPayableMinor, ccy)}
                  </span>
                </div>
                {row.fxMarkupLossMinor > 0 && (
                  <p className="num-tabular mt-1 text-[10px] font-medium text-red-700">
                    {locale === 'zh' ? '含隐性汇差：' : 'FX markup: '}
                    {formatMoney(row.fxMarkupLossMinor, ccy)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Collapsible Customs Valuation & Duty-Base Reconciler Drawer (lazy-loaded) */}
      {showCustomsPanel && shipment && billItems && (
        <Suspense fallback={null}>
          <CustomsValuationPanel
            locale={locale}
            shipment={shipment}
            billItems={billItems}
            report={report}
          />
        </Suspense>
      )}

      {/* Collapsible Landed Freight Cost & Multi-SKU Zero-Drift Allocation Drawer */}
      {showAllocator && (
        <section className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
              <Calculator className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh'
                ? '落地运费成本核算与多 SKU 分摊工作台'
                : 'Landed Freight Costing & Multi-SKU Allocation'}
            </span>
            <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAllocTab('multi_sku')}
                className={`cursor-pointer rounded px-2.5 py-1 font-medium transition ${
                  allocTab === 'multi_sku'
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                {locale === 'zh' ? '多 SKU 精准分摊 (零尾差)' : 'Multi-SKU Allocation'}
              </button>
              <button
                type="button"
                onClick={() => setAllocTab('single_sku')}
                className={`cursor-pointer rounded px-2.5 py-1 font-medium transition ${
                  allocTab === 'single_sku'
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                {locale === 'zh' ? '整票单件均摊' : 'Single-SKU Quick Guard'}
              </button>
            </div>
          </div>

          {allocTab === 'multi_sku' ? (
            <Suspense fallback={null}>
              <SkuAllocationPanel locale={locale} report={report} shipment={shipment} />
            </Suspense>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-zinc-600">
                  <span>{locale === 'zh' ? `货值 (${ccy})` : `Cargo Value (${ccy})`}</span>
                  <input
                    type="number"
                    min={0}
                    step="1000"
                    value={cargoValue}
                    onChange={(e) => setCargoValue(e.target.value)}
                    className="num-tabular w-28 rounded-md border border-zinc-200 px-2 py-1 font-medium text-zinc-900 focus:border-zinc-500 focus:outline-none"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-zinc-600">
                  <span>{locale === 'zh' ? '件数 / 箱数' : 'Units / Ctns'}</span>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    value={unitCount}
                    onChange={(e) => setUnitCount(e.target.value)}
                    className="num-tabular w-20 rounded-md border border-zinc-200 px-2 py-1 font-medium text-zinc-900 focus:border-zinc-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="num-tabular flex flex-wrap items-center gap-5">
                {allocation.costPerUnitAfterMinor !== null && (
                  <div>
                    <span className="text-[10px] text-zinc-500">
                      {locale === 'zh' ? '单件审定运费' : 'Audited / Unit'}
                    </span>
                    <p className="font-semibold text-zinc-900">
                      {formatMoney(allocation.costPerUnitAfterMinor, ccy)}
                      {allocation.savingPerUnitMinor !== null && allocation.savingPerUnitMinor > 0 && (
                        <span className="ml-1 text-[11px] font-medium text-emerald-700">
                          (−{formatMoney(allocation.savingPerUnitMinor, ccy)})
                        </span>
                      )}
                    </p>
                  </div>
                )}

                {allocation.costPerCbmAfterMinor !== null && (
                  <div>
                    <span className="text-[10px] text-zinc-500">
                      {locale === 'zh' ? '单方运费 (/CBM)' : 'Per CBM'}
                    </span>
                    <p className="font-semibold text-zinc-900">
                      {formatMoney(allocation.costPerCbmAfterMinor, ccy)}
                    </p>
                  </div>
                )}

                {allocation.costPerKgAfterMinor !== null && (
                  <div>
                    <span className="text-[10px] text-zinc-500">
                      {locale === 'zh' ? '单公斤运费 (/KG)' : 'Per KG'}
                    </span>
                    <p className="font-semibold text-zinc-900">
                      {formatMoney(allocation.costPerKgAfterMinor, ccy)}
                    </p>
                  </div>
                )}

                {allocation.freightToValueBeforePct !== null &&
                  allocation.freightToValueAfterPct !== null && (
                    <div>
                      <span className="text-[10px] text-zinc-500">
                        {locale === 'zh' ? '运费占货值比' : 'Freight / Value'}
                      </span>
                      <p className="font-semibold text-zinc-900">
                        {allocation.freightToValueBeforePct}% →{' '}
                        <span className="text-emerald-700">{allocation.freightToValueAfterPct}%</span>
                      </p>
                    </div>
                  )}

                {allocation.grossMarginProtectedPct !== null &&
                  allocation.grossMarginProtectedPct > 0 && (
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">
                      {locale === 'zh' ? '保护毛利率 +' : 'Margin Protected +'}
                      {allocation.grossMarginProtectedPct}%
                    </span>
                  )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
