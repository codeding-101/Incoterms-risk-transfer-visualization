import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Crosshair,
  Info,
  RotateCcw,
  ShieldCheck,
  Wand2,
} from 'lucide-react'
import type {
  AuditFinding,
  AuditReport,
  AuditSeverity,
  BillLineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import { getQuickFixSuggestion } from '@/domain/audit/quickFix'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { formatMoney } from '@/domain/primitives/money'
import { CATEGORY_LABELS, SEVERITY_LABELS, UI_TEXT, type Locale } from '../i18n'

const RULE_MATRIX = [
  { code: 'R1', id: 'R1_ARITHMETIC', zh: '算术', en: 'Math' },
  { code: 'R2', id: 'R2_DUPLICATE', zh: '重收', en: 'Dup' },
  { code: 'R3', id: 'R3_UNIT_MISMATCH', zh: '单位', en: 'Unit' },
  { code: 'R4', id: 'R4_QUOTE_VARIANCE', zh: '报价', en: 'Quote' },
  { code: 'R5', id: 'R5_FX_MARKUP', zh: '汇差', en: 'FX' },
  { code: 'R6', id: 'R6_INCOTERM_BENCHMARK', zh: '术语', en: 'Term' },
  { code: 'R7', id: 'R7_CHARGEABLE_WEIGHT', zh: '泡重', en: 'W/M' },
  { code: 'R8', id: 'R8_PRIOR_LEDGER_DUP', zh: '跨月', en: 'Prior' },
  { code: 'R9', id: 'R9_LCL_DEST_TRAP', zh: '拼箱', en: 'LCL' },
  { code: 'R10', id: 'R10_JUNK_AND_ANOMALY_FEE', zh: '杂费', en: 'Junk' },
  { code: 'R11', id: 'R11_AIR_FSC_WEIGHT_BREAK', zh: '空运', en: 'Air' },
  { code: 'R12', id: 'R12_TRADE_LANE_GEO_AUDIT', zh: '航线', en: 'Lane' },
  { code: 'R13', id: 'R13_FREIGHT_VAT_TAX_AUDIT', zh: '税点', en: 'VAT' },
  { code: 'R14', id: 'R14_CUSTOM_POLICY', zh: '红线', en: 'Policy' },
] as const

interface FindingsInspectorProps {
  locale: Locale
  report: AuditReport
  shipment?: ShipmentContext
  billItems?: BillLineItem[]
  selectedLineId: string | null
  onLocateLine: (lineItemId: string) => void
  onApplyQuickFix?: (finding: AuditFinding) => void
  canUndoFix?: boolean
  onUndoFix?: () => void
  ddSample?: DDCalculationInput
  onOpenDDWorkbench?: () => void
  activePolicyCount?: number
  onOpenPolicies?: () => void
}

export function FindingsInspector({
  locale,
  report,
  shipment,
  billItems,
  selectedLineId,
  onLocateLine,
  onApplyQuickFix,
  canUndoFix = false,
  onUndoFix,
  ddSample,
  onOpenDDWorkbench,
  activePolicyCount = 0,
  onOpenPolicies,
}: FindingsInspectorProps) {
  const t = UI_TEXT[locale]
  const [severityFilter, setSeverityFilter] = useState<'all' | AuditSeverity>('all')
  const [ruleFilter, setRuleFilter] = useState<string | null>(null)
  const [showMatrix, setShowMatrix] = useState(true)

  const ruleHitMap = useMemo(() => {
    const map = new Map<string, { count: number; worst: AuditSeverity }>()
    const order: Record<AuditSeverity, number> = { error: 0, warning: 1, advisory: 2 }
    for (const f of report.findings) {
      const prev = map.get(f.ruleId)
      if (!prev) {
        map.set(f.ruleId, { count: 1, worst: f.severity })
      } else {
        prev.count += 1
        if (order[f.severity] < order[prev.worst]) prev.worst = f.severity
      }
    }
    return map
  }, [report.findings])

  const filteredFindings = useMemo(() => {
    const bySev =
      severityFilter === 'all'
        ? report.findings
        : report.findings.filter((f) => f.severity === severityFilter)
    const base = ruleFilter ? bySev.filter((f) => f.ruleId === ruleFilter) : bySev

    const rank: Record<AuditSeverity, number> = { error: 0, warning: 1, advisory: 2 }
    return [...base].sort((a, b) => rank[a.severity] - rank[b.severity])
  }, [report.findings, severityFilter, ruleFilter])

  const ddResult = useMemo(() => {
    if (!ddSample) return null
    try {
      return calculateDD(ddSample)
    } catch {
      return null
    }
  }, [ddSample])

  return (
    <aside className="flex flex-col gap-4">
      <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="border-b border-slate-200 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="whitespace-nowrap text-sm font-bold text-slate-900">{t.inspectorTitle}</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowMatrix((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <ShieldCheck className="h-3 w-3 text-teal-600" />
                {locale === 'zh'
                  ? `R1–R14 (${ruleHitMap.size} 命中)`
                  : `R1–R14 (${ruleHitMap.size} hit)`}
              </button>
              {onOpenPolicies && (
                <button
                  type="button"
                  onClick={onOpenPolicies}
                  className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                    activePolicyCount > 0
                      ? 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {activePolicyCount > 0
                    ? locale === 'zh'
                      ? `红线 ${activePolicyCount} 生效`
                      : `${activePolicyCount} Policy`
                    : locale === 'zh'
                      ? '+红线'
                      : '+Policy'}
                </button>
              )}
              {canUndoFix && onUndoFix && (
                <button
                  type="button"
                  onClick={onUndoFix}
                  className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  {locale === 'zh' ? '撤回修正' : 'Undo Fix'}
                </button>
              )}
              <span className="num-tabular whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                {filteredFindings.length}
              </span>
            </div>
          </div>

          {/* ESLint-Style Live R1-R14 Rule Coverage Matrix */}
          {showMatrix && (
            <div className="mt-2.5 flex flex-wrap gap-1">
              {RULE_MATRIX.map((r) => {
                const hit = ruleHitMap.get(r.id)
                const selected = ruleFilter === r.id
                const cls = hit
                  ? hit.worst === 'error'
                    ? selected
                      ? 'border-rose-700 bg-rose-600 text-white'
                      : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                    : hit.worst === 'warning'
                      ? selected
                        ? 'border-amber-700 bg-amber-600 text-white'
                        : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : selected
                        ? 'border-sky-700 bg-sky-600 text-white'
                        : 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100'
                  : 'border-emerald-200/80 bg-emerald-50/40 text-emerald-700'

                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={!hit}
                    onClick={() => setRuleFilter((prev) => (prev === r.id ? null : r.id))}
                    title={
                      hit
                        ? `${r.code} (${locale === 'zh' ? r.zh : r.en}): ${hit.count} hit(s)`
                        : `${r.code} (${locale === 'zh' ? r.zh : r.en}): PASS`
                    }
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                      hit ? 'cursor-pointer' : 'cursor-default opacity-85'
                    } ${cls}`}
                  >
                    <span>
                      {r.code}·{locale === 'zh' ? r.zh : r.en}
                    </span>
                    <span>{hit ? hit.count : '✓'}</span>
                  </button>
                )
              })}
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {(['all', 'error', 'warning', 'advisory'] as const).map((level) => {
              const active = severityFilter === level
              const count =
                level === 'all' ? report.findings.length : report.counts[level]
              const label =
                level === 'all' ? t.filterAll : SEVERITY_LABELS[locale][level]
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => setSeverityFilter(level)}
                  className={`num-tabular cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {label} ({count})
                </button>
              )
            })}
          </div>
        </div>

        <div className="max-h-[640px] divide-y divide-slate-100 overflow-y-auto">
          {filteredFindings.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500" />
              <p className="mt-2.5 text-sm font-semibold text-slate-900">{t.noFindingsTitle}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{t.noFindingsDesc}</p>
            </div>
          ) : (
            filteredFindings.map((finding) => {
              const isFocused = selectedLineId === finding.lineItemId
              const styles =
                finding.severity === 'error'
                  ? {
                      badge: 'bg-rose-100 text-rose-800 border-rose-200',
                      icon: <AlertOctagon className="h-3.5 w-3.5 text-rose-600" />,
                      amount: 'text-rose-700',
                    }
                  : finding.severity === 'warning'
                    ? {
                        badge: 'bg-amber-100 text-amber-900 border-amber-200',
                        icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />,
                        amount: 'text-amber-800',
                      }
                    : {
                        badge: 'bg-sky-100 text-sky-800 border-sky-200',
                        icon: <Info className="h-3.5 w-3.5 text-sky-600" />,
                        amount: 'text-sky-700',
                      }

              return (
                <article
                  key={finding.id}
                  onClick={() => onLocateLine(finding.lineItemId)}
                  className={`cursor-pointer p-4 transition ${
                    isFocused ? 'bg-teal-50/70' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {styles.icon}
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${styles.badge}`}
                      >
                        {CATEGORY_LABELS[locale][finding.category]}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {finding.ruleId}
                      </span>
                    </div>

                    {finding.disputedAmountMinor > 0 && (
                      <span className={`num-tabular shrink-0 text-xs font-bold ${styles.amount}`}>
                        {finding.isAdvisory ? t.advisoryAmount : t.disputableAmount}{' '}
                        {formatMoney(finding.disputedAmountMinor, report.settlementCurrency)}
                      </span>
                    )}
                  </div>

                  <h3 className="mt-2 text-xs font-bold text-slate-900">
                    {locale === 'zh' ? finding.titleZh : finding.titleEn}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {locale === 'zh' ? finding.detailZh : finding.detailEn}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    {onApplyQuickFix && shipment && billItems ? (
                      (() => {
                        const fix = getQuickFixSuggestion(finding, shipment, billItems)
                        if (!fix) return <span />
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onApplyQuickFix(finding)
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-100"
                          >
                            <Wand2 className="h-3 w-3" />
                            {locale === 'zh' ? fix.labelZh : fix.labelEn}
                          </button>
                        )
                      })()
                    ) : (
                      <span />
                    )}
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700">
                      <Crosshair className="h-3 w-3" />
                      {t.clickToLocate}
                    </span>
                  </div>
                </article>
              )
            })
          )}
        </div>
      </div>

      {/* Linked D&D Engine Preview Card (powered by Phase 1 calculateDD) */}
      {ddResult && (
        <section className="rounded-xl border border-slate-200 bg-slate-900 p-4 text-slate-100 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-teal-400" />
              <h3 className="text-xs font-bold text-white">{t.ddPreviewTitle}</h3>
            </div>
            <span className="rounded bg-teal-900/80 px-2 py-0.5 text-[10px] font-semibold text-teal-200">
              USLAX 40HQ
            </span>
          </div>

          <p className="mt-1 text-[11px] text-slate-400">
            {locale === 'zh'
              ? '已与 D&D 逐日核查台实时同步，可点击下方按钮展开逐日日历与抗辩模拟器。'
              : 'Synced live with the D&D Verifier — open the full day-by-day timeline to toggle dispute days.'}
          </p>

          <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg bg-slate-800/80 p-2.5">
              <p className="text-[11px] text-slate-400">{t.ddBilled}</p>
              <p className="num-tabular mt-0.5 font-bold text-white">
                {ddResult.billedTotalMinor !== undefined
                  ? formatMoney(ddResult.billedTotalMinor, ddResult.currency)
                  : '—'}
              </p>
            </div>
            <div className="rounded-lg bg-slate-800/80 p-2.5">
              <p className="text-[11px] text-slate-400">{t.ddStrict}</p>
              <p className="num-tabular mt-0.5 font-bold text-amber-300">
                {formatMoney(ddResult.strictTotalMinor, ddResult.currency)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-800/80 p-2.5">
              <p className="text-[11px] text-slate-400">{t.ddAudited}</p>
              <p className="num-tabular mt-0.5 font-bold text-teal-300">
                {formatMoney(ddResult.auditedTotalMinor, ddResult.currency)}
              </p>
            </div>
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/60 p-2.5">
              <p className="text-[11px] text-emerald-300">{t.ddOvercharge}</p>
              <p className="num-tabular mt-0.5 font-bold text-emerald-200">
                {ddResult.overchargeVsBilledMinor !== undefined
                  ? formatMoney(ddResult.overchargeVsBilledMinor, ddResult.currency)
                  : '—'}
              </p>
            </div>
          </div>

          {ddResult.demurrageSummary && ddResult.detentionSummary && (
            <p className="num-tabular mt-3 text-[11px] text-slate-300">
              {t.ddDaysSummary}:{' '}
              <span className="font-semibold text-white">
                Demurrage ({ddResult.demurrageSummary.freeDaysUsed}F /{' '}
                {ddResult.demurrageSummary.skippedWeekendHolidayDays}H /{' '}
                {ddResult.demurrageSummary.disputedExcusedDays}D /{' '}
                {ddResult.demurrageSummary.chargeableDays}B) · Detention (
                {ddResult.detentionSummary.freeDaysUsed}F /{' '}
                {ddResult.detentionSummary.chargeableDays}B)
              </span>
            </p>
          )}

          {onOpenDDWorkbench && (
            <button
              type="button"
              onClick={onOpenDDWorkbench}
              className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-teal-500"
            >
              {locale === 'zh' ? '打开完整逐日核查台与抗辩日历' : 'Open Interactive D&D Timeline'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </section>
      )}
    </aside>
  )
}
