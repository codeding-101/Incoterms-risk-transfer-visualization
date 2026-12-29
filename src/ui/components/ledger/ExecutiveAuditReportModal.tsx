import { useMemo, useState } from 'react'
import { Check, Copy, Download, FileText, Printer, ShieldCheck, X } from 'lucide-react'
import { computeMonthEndAccrual } from '@/domain/accounting/monthEndAccrual'
import { buildExecutiveCfoHtmlReport } from '@/domain/analytics/executiveHtmlReportExporter'
import type { LedgerVisualAnalytics } from '@/domain/analytics/ledgerTrends'
import {
  buildExecutiveMarkdownBrief,
  type SpendIntelligenceReport,
} from '@/domain/analytics/spendIntelligence'
import type { LedgerAnalytics, LedgerRecord } from '@/storage/auditLedger'
import { formatMoney } from '@/domain/primitives/money'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { CATEGORY_LABELS, type Locale } from '../../i18n'

const PROFILE_STORAGE_KEY = 'freightlint:cfo-report-profile:v1'

interface ReportProfile {
  companyName: string
  periodLabel: string
  preparedBy: string
}

function loadProfile(): ReportProfile {
  const defaultPeriod = new Date().toISOString().slice(0, 7)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ReportProfile>
        return {
          companyName: parsed.companyName || 'Global Trade Operations',
          periodLabel: parsed.periodLabel || defaultPeriod,
          preparedBy: parsed.preparedBy || 'Logistics & Finance Audit',
        }
      }
    }
  } catch {
    // ignore storage failures
  }
  return {
    companyName: 'Global Trade Operations',
    periodLabel: defaultPeriod,
    preparedBy: 'Logistics & Finance Audit',
  }
}

function saveProfile(profile: ReportProfile): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile))
    }
  } catch {
    // ignore storage failures
  }
}

interface ExecutiveAuditReportModalProps {
  locale: Locale
  analytics: LedgerAnalytics
  intelligence: SpendIntelligenceReport
  visualAnalytics?: LedgerVisualAnalytics
  records?: LedgerRecord[]
  onClose: () => void
}

export function ExecutiveAuditReportModal({
  locale,
  analytics,
  intelligence,
  visualAnalytics,
  records,
  onClose,
}: ExecutiveAuditReportModalProps) {
  const isZh = locale === 'zh'
  const [profile, setProfile] = useState<ReportProfile>(() => loadProfile())
  const [copied, setCopied] = useState(false)

  const updateProfile = (patch: Partial<ReportProfile>) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch }
      saveProfile(next)
      return next
    })
  }

  const markdownBrief = useMemo(
    () =>
      buildExecutiveMarkdownBrief({
        locale,
        companyName: profile.companyName,
        periodLabel: profile.periodLabel,
        savingsByCurrency: analytics.savingsByCurrency,
        intelligence,
      }),
    [locale, profile.companyName, profile.periodLabel, analytics.savingsByCurrency, intelligence],
  )

  const handleCopyBrief = async () => {
    try {
      await navigator.clipboard.writeText(markdownBrief)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard unavailable
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10)

  const handleDownloadHtml = () => {
    const accrualReport =
      records && records.length > 0
        ? computeMonthEndAccrual(records, {
            period: profile.periodLabel,
            asOfDate: todayIso,
            standard: isZh ? 'CAS_CN' : 'IFRS_GAAP',
          })
        : undefined
    const html = buildExecutiveCfoHtmlReport({
      companyName: profile.companyName,
      periodLabel: profile.periodLabel,
      preparedBy: profile.preparedBy,
      locale,
      generatedDate: todayIso,
      savingsByCurrency: analytics.savingsByCurrency.map((c) => ({
        currency: c.currency,
        billedMinor: c.totalBilledMinor,
        savedMinor: c.totalHardSavedMinor,
        realizedRecoveredMinor: c.realizedSavedMinor,
        auditCount: c.auditCount,
      })),
      intelligence,
      visualAnalytics,
      accrualReport,
    })
    const safePeriod = profile.periodLabel.replace(/[^0-9A-Za-z_-]+/g, '_') || todayIso
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    triggerLocalDownload(blob, `FreightLint-CFO-Audit-${safePeriod}.html`)
  }

  const tierLabel = (tier: 'preferred' | 'watchlist' | 'rebid') => {
    if (tier === 'preferred') return isZh ? '优先续约' : 'PREFERRED'
    if (tier === 'rebid') return isZh ? '建议替换' : 'REBID'
    return isZh ? '观察限价' : 'WATCHLIST'
  }

  const tierCls = (tier: 'preferred' | 'watchlist' | 'rebid') => {
    if (tier === 'preferred') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
    if (tier === 'rebid') return 'border-red-200 bg-red-50 text-red-700'
    return 'border-amber-200 bg-amber-50 text-amber-800'
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cfo-report-title"
    >
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Top Modal Controls (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 bg-zinc-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-zinc-700" />
            <h2 id="cfo-report-title" className="text-sm font-semibold text-zinc-950">
              {isZh
                ? '季度财务 / 货代合规续约审计报告 (A4 打印版)'
                : 'Executive Freight Audit & Forwarder Scorecard Report (A4)'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyBrief()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied
                ? isZh
                  ? '已复制简报'
                  : 'Copied Brief'
                : isZh
                  ? '复制 Markdown 简报'
                  : 'Copy Markdown Brief'}
            </button>
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
            >
              <Download className="h-3.5 w-3.5 text-zinc-500" />
              {isZh ? '导出离线 HTML' : 'Export HTML'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Printer className="h-3.5 w-3.5" />
              {isZh ? '打印 / 另存 PDF' : 'Print / Save PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Editable Header Strip (no-print) */}
        <div className="no-print grid grid-cols-1 gap-2 border-b border-zinc-200 bg-white px-5 py-2.5 text-xs sm:grid-cols-3">
          <label className="block">
            <span className="text-[10px] font-medium text-zinc-500">
              {isZh ? '报告主体 / 公司抬头' : 'Company / Entity Name'}
            </span>
            <input
              type="text"
              value={profile.companyName}
              onChange={(e) => updateProfile({ companyName: e.target.value })}
              className="mt-0.5 w-full rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-medium text-zinc-500">
              {isZh ? '统计周期' : 'Reporting Period'}
            </span>
            <input
              type="text"
              value={profile.periodLabel}
              onChange={(e) => updateProfile({ periodLabel: e.target.value })}
              className="mt-0.5 w-full rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-medium text-zinc-500">
              {isZh ? '编制部门 / 经办人' : 'Prepared By'}
            </span>
            <input
              type="text"
              value={profile.preparedBy}
              onChange={(e) => updateProfile({ preparedBy: e.target.value })}
              className="mt-0.5 w-full rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </label>
        </div>

        {/* Printable A4 Executive Sheet */}
        <div className="print-sheet flex-1 overflow-y-auto bg-white p-6 text-zinc-900 sm:p-8">
          <div className="border-b-2 border-zinc-950 pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                  FREIGHTLINT EXECUTIVE AUDIT MEMORANDUM · LOCAL-FIRST
                </p>
                <h1 className="mt-1 text-lg font-bold tracking-tight text-zinc-950">
                  {isZh
                    ? '国际物流运费审计、Credit Note 追回与货代续约评估报告'
                    : 'International Freight Audit, Credit Note Recovery & Forwarder Renewal Report'}
                </h1>
              </div>
              <div className="text-right text-xs text-zinc-600">
                <p className="font-semibold text-zinc-950">{profile.companyName}</p>
                <p>
                  {isZh ? '统计周期：' : 'Period: '}
                  {profile.periodLabel}
                </p>
                <p>
                  {isZh ? '出具日期：' : 'Issued: '}
                  {todayIso}
                </p>
              </div>
            </div>
          </div>

          {/* 1. Multi-Currency Executive Summary */}
          <div className="mt-5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
              {isZh ? '一、总体审计与实追成效汇总' : '1. Overall Audit & Realized Recovery Summary'}
            </h3>
            <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded border border-zinc-200 p-3">
                <p className="text-[10px] text-zinc-500">{isZh ? '归档审单总量' : 'Archived Audits'}</p>
                <p className="num-tabular mt-1 text-lg font-bold text-zinc-950">
                  {intelligence.totalAudits}
                </p>
              </div>
              <div className="rounded border border-zinc-200 p-3">
                <p className="text-[10px] text-zinc-500">{isZh ? '零差错洁净率' : 'Clean-Bill Rate'}</p>
                <p className="num-tabular mt-1 text-lg font-bold text-zinc-950">
                  {intelligence.cleanRatePct}%
                </p>
              </div>
              <div className="rounded border border-zinc-200 p-3">
                <p className="text-[10px] text-zinc-500">{isZh ? '评估货代数量' : 'Forwarders Scored'}</p>
                <p className="num-tabular mt-1 text-lg font-bold text-zinc-950">
                  {intelligence.forwarderRenewals.length}
                </p>
              </div>
              <div className="rounded border border-zinc-200 p-3">
                <p className="text-[10px] text-zinc-500">{isZh ? 'R16 显著暗涨项' : 'R16 Spiking Lanes'}</p>
                <p className="num-tabular mt-1 text-lg font-bold text-red-700">
                  {intelligence.spikingChargeCount}
                </p>
              </div>
            </div>

            {analytics.savingsByCurrency.length > 0 && (
              <table className="mt-3 w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-300 bg-zinc-50 text-left text-[10px] font-semibold uppercase text-zinc-600">
                    <th className="px-2.5 py-2">{isZh ? '结算币种' : 'Currency'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '票数' : 'Audits'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '审单总额' : 'Total Billed'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '检出多收' : 'Claimed Reduction'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '实追 Credit Note' : 'Realized CN'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '实追率' : 'Recovery %'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {analytics.savingsByCurrency.map((s) => {
                    const pct =
                      s.totalHardSavedMinor > 0
                        ? `${Math.min(100, (s.realizedSavedMinor / s.totalHardSavedMinor) * 100).toFixed(1)}%`
                        : '—'
                    return (
                      <tr key={s.currency}>
                        <td className="px-2.5 py-2 font-mono font-semibold">{s.currency}</td>
                        <td className="num-tabular px-2.5 py-2 text-right">{s.auditCount}</td>
                        <td className="num-tabular px-2.5 py-2 text-right">
                          {formatMoney(s.totalBilledMinor, s.currency)}
                        </td>
                        <td className="num-tabular px-2.5 py-2 text-right font-semibold text-red-700">
                          {formatMoney(s.totalHardSavedMinor, s.currency)}
                        </td>
                        <td className="num-tabular px-2.5 py-2 text-right font-semibold text-emerald-700">
                          {formatMoney(s.realizedSavedMinor, s.currency)}
                        </td>
                        <td className="num-tabular px-2.5 py-2 text-right font-mono">{pct}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* 2. Forwarder Renewal Scorecard */}
          {intelligence.forwarderRenewals.length > 0 && (
            <div className="mt-6">
              <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                {isZh ? '二、货代合规评级与续约决策矩阵' : '2. Forwarder Compliance Scorecard & Renewal Matrix'}
              </h3>
              <table className="mt-2 w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-300 bg-zinc-50 text-left text-[10px] font-semibold uppercase text-zinc-600">
                    <th className="px-2.5 py-2">{isZh ? '货代名称' : 'Forwarder'}</th>
                    <th className="px-2.5 py-2 text-center">{isZh ? '评级' : 'Grade'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '多收率' : 'Overcharge'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '实追回' : 'Realized'}</th>
                    <th className="px-2.5 py-2">{isZh ? '续约建议' : 'Renewal Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {intelligence.forwarderRenewals.map((f) => (
                    <tr key={`${f.forwarderName}-${f.currency}`}>
                      <td className="px-2.5 py-2 font-medium text-zinc-950">
                        {f.forwarderName}{' '}
                        <span className="font-mono text-[10px] text-zinc-400">({f.auditCount})</span>
                      </td>
                      <td className="px-2.5 py-2 text-center font-mono font-semibold">
                        {f.grade} ({f.integrityScore})
                      </td>
                      <td className="num-tabular px-2.5 py-2 text-right">{f.overchargeRatePct}%</td>
                      <td className="num-tabular px-2.5 py-2 text-right">
                        {formatMoney(f.realizedRecoveredMinor, f.currency)}
                      </td>
                      <td className="px-2.5 py-2">
                        <span
                          className={`mr-1.5 inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${tierCls(f.tier)}`}
                        >
                          {tierLabel(f.tier)}
                        </span>
                        <span className="text-[11px] text-zinc-600">
                          {isZh ? f.actionZh : f.actionEn}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 3. R16 Historical Lane Rate-Creep Table */}
          {intelligence.chargeCreepTrends.length > 0 && (
            <div className="mt-6">
              <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                {isZh ? '三、同航线历史单价漂移追踪 (R16)' : '3. Historical Lane Unit-Price Drift (R16)'}
              </h3>
              <table className="mt-2 w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-300 bg-zinc-50 text-left text-[10px] font-semibold uppercase text-zinc-600">
                    <th className="px-2.5 py-2">{isZh ? '费用科目' : 'Charge'}</th>
                    <th className="px-2.5 py-2">{isZh ? '港口 / 形态' : 'Port / Equip'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '早期单价' : 'First Rate'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '最新单价' : 'Latest Rate'}</th>
                    <th className="px-2.5 py-2 text-right">{isZh ? '变动幅度' : 'Drift'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200">
                  {intelligence.chargeCreepTrends.slice(0, 10).map((t) => (
                    <tr key={t.key}>
                      <td className="px-2.5 py-1.5 font-medium">{isZh ? t.labelZh : t.labelEn}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px] text-zinc-600">
                        {t.originPortCode} · {t.equipmentLabel} ({t.shipmentCount})
                      </td>
                      <td className="num-tabular px-2.5 py-1.5 text-right">
                        {formatMoney(t.firstUnitPriceMinor, t.currency)}
                      </td>
                      <td className="num-tabular px-2.5 py-1.5 text-right font-semibold">
                        {formatMoney(t.latestUnitPriceMinor, t.currency)}
                      </td>
                      <td
                        className={`num-tabular px-2.5 py-1.5 text-right font-mono font-semibold ${
                          t.status === 'spiking'
                            ? 'text-red-700'
                            : t.status === 'rising'
                              ? 'text-amber-700'
                              : t.status === 'declining'
                                ? 'text-emerald-700'
                                : 'text-zinc-600'
                        }`}
                      >
                        {t.driftPct > 0 ? `+${t.driftPct}%` : `${t.driftPct}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 4. Top Leakage Categories */}
          {analytics.categoryBreakdown.length > 0 && (
            <div className="mt-6">
              <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                {isZh ? '四、高频费用漏损维度分布' : '4. Top Discrepancy Leakage Categories'}
              </h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {analytics.categoryBreakdown.slice(0, 8).map(({ category, count }) => (
                  <span
                    key={category}
                    className="rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] text-zinc-800"
                  >
                    {CATEGORY_LABELS[locale][category]}:{' '}
                    <strong className="num-tabular">{count}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Footer & Local SHA-256 Evidence Seal */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-300 pt-3 text-[10px] text-zinc-500">
            <span>
              {isZh ? '编制：' : 'Prepared by: '}
              {profile.preparedBy} · FreightLint Local-First Engine
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-zinc-700">
              <ShieldCheck className="h-3 w-3 text-zinc-500" />
              SHA-256: {intelligence.evidenceStamp.shortCode}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
