import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  GitCompareArrows,
  Lock,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import type { RulesPack } from '@/rules/types'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  buildSecondRoundPushbackText,
  diffBillRevisions,
  type RevisionChangeKind,
} from '@/domain/audit/revisionDiff'
import { formatMoney } from '@/domain/primitives/money'
import type { LedgerRecord } from '@/storage/auditLedger'
import type { ExportLanguage } from '@/exporters/disputeSheet'
import type { Locale } from '../i18n'

export interface RevisionBaselineSnapshot {
  label: string
  capturedAt: string
  items: BillLineItem[]
  report: AuditReport
}

interface RevisionDiffPanelProps {
  locale: Locale
  shipment: ShipmentContext
  currentBillItems: BillLineItem[]
  currentReport: AuditReport
  baselineSnapshot: RevisionBaselineSnapshot | null
  ledgerRecords: LedgerRecord[]
  rulesPack: RulesPack
  onLockCurrentAsBaseline: () => void
  onSelectLedgerAsBaseline: (record: LedgerRecord) => void
  onLoadDemoBaitAndSwitch: () => void
  onClearBaseline: () => void
  onOpenImportV2File: () => void
}

const KIND_META: Record<
  RevisionChangeKind,
  { zh: string; en: string; badgeCls: string; rowCls: string }
> = {
  stealth_increase: {
    zh: '暗涨回潮',
    en: 'Stealth Hike',
    badgeCls: 'border-red-300 bg-red-600 text-white',
    rowCls: 'bg-red-50/40',
  },
  newly_injected: {
    zh: '暗增杂费',
    en: 'New Injected',
    badgeCls: 'border-red-300 bg-red-600 text-white',
    rowCls: 'bg-red-50/40',
  },
  unchanged_disputed: {
    zh: '未修正',
    en: 'Unresolved',
    badgeCls: 'border-amber-200 bg-amber-50 text-amber-800',
    rowCls: 'bg-amber-50/20',
  },
  reduced: {
    zh: '已降价',
    en: 'Reduced',
    badgeCls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    rowCls: 'bg-white',
  },
  resolved_removed: {
    zh: '已删除',
    en: 'Removed',
    badgeCls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    rowCls: 'bg-white',
  },
  unchanged_clean: {
    zh: '无变化',
    en: 'Unchanged',
    badgeCls: 'border-zinc-200 bg-zinc-50 text-zinc-500',
    rowCls: 'bg-white',
  },
}

export function RevisionDiffPanel({
  locale,
  shipment,
  currentBillItems,
  currentReport,
  baselineSnapshot,
  ledgerRecords,
  rulesPack,
  onLockCurrentAsBaseline,
  onSelectLedgerAsBaseline,
  onLoadDemoBaitAndSwitch,
  onClearBaseline,
  onOpenImportV2File,
}: RevisionDiffPanelProps) {
  const [pushbackLang, setPushbackLang] = useState<ExportLanguage>(locale === 'en' ? 'en' : 'zh')
  const [copiedPushback, setCopiedPushback] = useState(false)

  const diff = useMemo(() => {
    if (!baselineSnapshot) return null
    return diffBillRevisions({
      shipment,
      baselineItems: baselineSnapshot.items,
      revisedItems: currentBillItems,
      baselineReport: baselineSnapshot.report,
      revisedReport: currentReport,
      rulesPack,
    })
  }, [baselineSnapshot, shipment, currentBillItems, currentReport, rulesPack])

  const handleCopyPushback = async () => {
    if (!diff) return
    const text = buildSecondRoundPushbackText(diff, shipment, pushbackLang)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopiedPushback(true)
    setTimeout(() => setCopiedPushback(false), 2000)
  }

  if (!baselineSnapshot || !diff) {
    return (
      <div className="p-6 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700">
          <GitCompareArrows className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-zinc-950">
          {locale === 'zh'
            ? '初版 vs 更正账单逐项比对（v1 → v2 防回潮防线）'
            : 'Original (v1) vs Revised (v2) Invoice Diff'}
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-500">
          {locale === 'zh'
            ? '锁定当前初版账单（或从本地台账选取已归档版本），随后拖入/粘贴货代发回的更正版 v2 账单；系统自动逐项校验争议项是否改干净，并精准抓出“改 A 暗涨 B”的汇率上调或新增杂费。'
            : 'Lock the current invoice as v1 (or pick an archived record from your local ledger), then import the forwarder’s revised v2 invoice to catch unfixed disputes, quiet FX hikes, or newly injected surcharges.'}
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={currentBillItems.length === 0}
            onClick={onLockCurrentAsBaseline}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
          >
            <Lock className="h-3.5 w-3.5" />
            {locale === 'zh' ? '锁定当前账单为初版 v1' : 'Lock Current Bill as v1'}
          </button>

          <button
            type="button"
            disabled={currentBillItems.length === 0}
            onClick={onLoadDemoBaitAndSwitch}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
            {locale === 'zh' ? '载入防回潮演示（v1→v2 暗涨样本）' : 'Run Bait-and-Switch Demo (v1→v2)'}
          </button>

          {ledgerRecords.length > 0 && (
            <select
              defaultValue=""
              aria-label={locale === 'zh' ? '从本地台账选取初版 v1' : 'Select v1 from Ledger'}
              onChange={(e) => {
                const rec = ledgerRecords.find((r) => r.id === e.target.value)
                if (rec) onSelectLedgerAsBaseline(rec)
                e.target.value = ''
              }}
              className="rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs font-medium text-zinc-700 focus:border-zinc-900 focus:outline-none"
            >
              <option value="">
                {locale === 'zh'
                  ? `从台账选取初版 v1 (${ledgerRecords.length} 票)...`
                  : `Pick v1 from Ledger (${ledgerRecords.length})...`}
              </option>
              {ledgerRecords.slice(0, 20).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.shipmentRef} · {r.forwarderName} ({r.savedAt.slice(0, 10)})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    )
  }

  const ccy = diff.settlementCurrency
  const verdictMeta =
    diff.verdict === 'bait_and_switch_detected'
      ? {
          cls: 'border-red-200 bg-red-50/75 text-red-900',
          icon: <AlertOctagon className="h-4 w-4 shrink-0 text-red-700" />,
          title:
            locale === 'zh'
              ? `检出更正版回潮风险：${diff.counts.stealth_increase} 项暗涨 + ${diff.counts.newly_injected} 项新增杂费（合计 +${formatMoney(diff.totalStealthAddedMinor, ccy)}）`
              : `Bait-and-Switch Detected: ${diff.counts.stealth_increase} stealth hike(s) + ${diff.counts.newly_injected} new charge(s) (+${formatMoney(diff.totalStealthAddedMinor, ccy)})`,
        }
      : diff.verdict === 'incomplete_revision'
        ? {
            cls: 'border-amber-200 bg-amber-50/75 text-amber-900',
            icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />,
            title:
              locale === 'zh'
                ? `更正版尚不完整：无暗涨回潮，但仍有 ${diff.unresolvedDisputedCount} 项初版争议分文未改`
                : `Incomplete Revision: No stealth hikes, but ${diff.unresolvedDisputedCount} v1 disputed item(s) remain unchanged`,
          }
        : {
            cls: 'border-emerald-200 bg-emerald-50/65 text-emerald-900',
            icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />,
            title:
              locale === 'zh'
                ? `复核通过：无暗涨回潮，更正版累计核减 ${formatMoney(diff.totalReducedMinor, ccy)}`
                : `Clean Revision: Zero stealth hikes, total reduction of ${formatMoney(diff.totalReducedMinor, ccy)} verified`,
          }

  return (
    <div className="space-y-3 p-4">
      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50/80 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-zinc-700">
          <Lock className="h-3.5 w-3.5 text-zinc-500" />
          <span className="font-semibold text-zinc-950">
            {locale === 'zh' ? '初版基线 (v1)：' : 'Baseline (v1):'}
          </span>
          <span className="font-mono text-[11px]">{baselineSnapshot.label}</span>
          <span className="text-[11px] text-zinc-400">({baselineSnapshot.items.length} {locale === 'zh' ? '行' : 'lines'})</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenImportV2File}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
          >
            <FileSpreadsheet className="h-3 w-3 text-zinc-400" />
            {locale === 'zh' ? '导入更正版 v2 文件' : 'Import Revised v2'}
          </button>

          <select
            value={pushbackLang}
            onChange={(e) => setPushbackLang(e.target.value as ExportLanguage)}
            aria-label={locale === 'zh' ? '催改函语言' : 'Pushback language'}
            className="rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700"
          >
            <option value="zh">中文</option>
            <option value="en">EN</option>
            <option value="bilingual">{locale === 'zh' ? '中英双语' : 'Bilingual'}</option>
          </select>

          <button
            type="button"
            onClick={() => void handleCopyPushback()}
            className="inline-flex cursor-pointer items-center gap-1 rounded bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800"
          >
            {copiedPushback ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            {copiedPushback
              ? locale === 'zh'
                ? '已复制二轮催改函'
                : 'Copied Pushback!'
              : locale === 'zh'
                ? '复制二轮催改函'
                : 'Copy Pushback'}
          </button>

          <button
            type="button"
            onClick={onClearBaseline}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100"
          >
            <RotateCcw className="h-3 w-3" />
            {locale === 'zh' ? '重置' : 'Reset'}
          </button>
        </div>
      </div>

      {/* Verdict Banner */}
      <div className={`flex items-center gap-2 rounded-md border px-3.5 py-2.5 text-xs font-semibold ${verdictMeta.cls}`}>
        {verdictMeta.icon}
        <span>{verdictMeta.title}</span>
      </div>

      {/* 3-Column Comparison Strip */}
      <div className="grid grid-cols-1 divide-y divide-zinc-200 overflow-hidden rounded-md border border-zinc-200 bg-white text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-3.5 py-2.5">
          <p className="text-[11px] text-zinc-500">{locale === 'zh' ? '初版 v1 总额' : 'Original v1 Total'}</p>
          <p className="num-tabular mt-1 text-base font-bold text-zinc-900">
            {formatMoney(diff.baselineTotalMinor, ccy)}
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[11px] text-zinc-500">{locale === 'zh' ? '更正版 v2 总额（净变幅）' : 'Revised v2 Total (Net)'}</p>
          <p className="num-tabular mt-1 text-base font-bold text-zinc-950">
            {formatMoney(diff.revisedTotalMinor, ccy)}
            <span
              className={`ml-1.5 font-mono text-xs font-semibold ${
                diff.netDeltaMinor > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              ({diff.netDeltaMinor > 0 ? '+' : ''}
              {formatMoney(diff.netDeltaMinor, ccy)})
            </span>
          </p>
        </div>
        <div className="px-3.5 py-2.5">
          <p className="text-[11px] text-zinc-500">{locale === 'zh' ? '有效核减 vs 暗涨回潮' : 'Reduced vs Stealth Added'}</p>
          <p className="num-tabular mt-1 text-xs font-semibold">
            <span className="text-emerald-700">−{formatMoney(diff.totalReducedMinor, ccy)}</span>
            <span className="mx-1.5 text-zinc-300">/</span>
            <span className={diff.totalStealthAddedMinor > 0 ? 'text-red-700' : 'text-zinc-500'}>
              +{formatMoney(diff.totalStealthAddedMinor, ccy)}
            </span>
          </p>
        </div>
      </div>

      {/* Line-by-Line Revision Diff Table */}
      <div className="overflow-x-auto rounded-md border border-zinc-200">
        <table className="w-full min-w-[680px] border-collapse text-left text-xs">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] text-zinc-500">
            <tr>
              <th className="w-24 px-3 py-2 font-medium">{locale === 'zh' ? '变动类型' : 'Status'}</th>
              <th className="px-3 py-2 font-medium">{locale === 'zh' ? '费用科目与核查说明' : 'Charge & Diagnostic Note'}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{locale === 'zh' ? '初版 v1' : 'v1'}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{locale === 'zh' ? '更正版 v2' : 'v2'}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{locale === 'zh' ? '净变动' : 'Delta'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {diff.rows.map((row) => {
              const meta = KIND_META[row.kind]
              return (
                <tr key={row.id} className={`align-top ${meta.rowCls}`}>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                    >
                      {locale === 'zh' ? meta.zh : meta.en}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-zinc-900">
                      {row.revisedName ?? row.baselineName ?? (locale === 'zh' ? row.labelZh : row.labelEn)}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-600">
                      {locale === 'zh' ? row.noteZh : row.noteEn}
                    </p>
                  </td>
                  <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right text-zinc-600">
                    {row.baselineSettlementMinor > 0
                      ? formatMoney(row.baselineSettlementMinor, ccy)
                      : '—'}
                    {row.baselineFxRate !== undefined && (
                      <div className="font-mono text-[10px] text-zinc-400">FX {row.baselineFxRate}</div>
                    )}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right font-medium text-zinc-900">
                    {row.revisedSettlementMinor > 0
                      ? formatMoney(row.revisedSettlementMinor, ccy)
                      : '—'}
                    {row.revisedFxRate !== undefined && (
                      <div
                        className={`font-mono text-[10px] ${
                          row.baselineFxRate !== undefined && row.revisedFxRate > row.baselineFxRate
                            ? 'font-semibold text-red-700'
                            : 'text-zinc-400'
                        }`}
                      >
                        FX {row.revisedFxRate}
                      </div>
                    )}
                  </td>
                  <td
                    className={`num-tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold ${
                      row.deltaSettlementMinor > 0
                        ? 'text-red-700'
                        : row.deltaSettlementMinor < 0
                          ? 'text-emerald-700'
                          : 'text-zinc-400'
                    }`}
                  >
                    {row.deltaSettlementMinor === 0
                      ? '0.00'
                      : `${row.deltaSettlementMinor > 0 ? '+' : ''}${formatMoney(row.deltaSettlementMinor, ccy)}`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
