import { AlertOctagon, AlertTriangle, Info, TrendingDown } from 'lucide-react'
import type { AuditReport } from '@/domain/audit/types'
import { formatMoney } from '@/domain/primitives/money'
import { UI_TEXT, type Locale } from '../i18n'

interface KpiSummaryStripProps {
  locale: Locale
  report: AuditReport
}

export function KpiSummaryStrip({ locale, report }: KpiSummaryStripProps) {
  const t = UI_TEXT[locale]
  const ccy = report.settlementCurrency
  const savingPct =
    report.totalBilledMinor > 0
      ? ((report.totalHardDisputedMinor / report.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  return (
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

      {/* 3. Audited Payable */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 shadow-2xs">
        <p className="text-xs font-semibold text-teal-800">{t.kpiAuditedPayable}</p>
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
  )
}
