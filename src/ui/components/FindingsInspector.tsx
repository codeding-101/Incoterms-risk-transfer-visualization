import { useEffect, useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crosshair,
  Info,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Wrench,
  X,
} from 'lucide-react'
import type {
  AuditFinding,
  AuditReport,
  AuditSeverity,
  BillLineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import { getFixableFindings, getQuickFixSuggestion } from '@/domain/audit/quickFix'
import {
  getEffectiveDecision,
  type FindingDecision,
  type FindingDecisionMap,
} from '@/domain/audit/resolution'
import type { DDCalculationResult } from '@/domain/dd/ddCalculator'
import { formatMoney } from '@/domain/primitives/money'
import type { CurrencyCode } from '@/rules'
import { CATEGORY_LABELS, SEVERITY_LABELS, UI_TEXT, type Locale } from '../i18n'

export function formatSingleFindingDisputeSnippet(
  finding: AuditFinding,
  settlementCurrency: CurrencyCode,
  locale: Locale,
  shipmentRef?: string,
  lineName?: string,
): string {
  const refTag = shipmentRef?.trim()
  const chargeTag = lineName?.trim()
  const amountStr =
    finding.disputedAmountMinor > 0
      ? formatMoney(finding.disputedAmountMinor, settlementCurrency)
      : ''

  if (locale === 'zh') {
    const header = `【账单核对${refTag ? `｜单号 ${refTag}` : ''}】${chargeTag ? `${chargeTag} · ` : ''}${finding.titleZh}`
    const amt = amountStr ? `（拟核减 ${amountStr}）` : ''
    return `${header}${amt}\n核查说明：${finding.detailZh}\n请核实并重发对账单，谢谢。`
  }
  const header = `[Bill Audit${refTag ? ` | Ref ${refTag}` : ''}] ${chargeTag ? `${chargeTag} · ` : ''}${finding.titleEn}`
  const amt = amountStr ? ` (Disputed: ${amountStr})` : ''
  return `${header}${amt}\nDetail: ${finding.detailEn}\nPlease verify and provide a revised debit note.`
}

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
  { code: 'R15', id: 'R15_EQUIPMENT_AND_CONTAINER_AUDIT', zh: '设备', en: 'Equip' },
  { code: 'R16', id: 'R16_HISTORICAL_PRICE_DRIFT', zh: '暗涨', en: 'Drift' },
  { code: 'R17', id: 'R17_EXPRESS_AND_RAIL_AUDIT', zh: '快铁', en: 'Exp/Rail' },
  { code: 'R18', id: 'R18_BILLING_COMPLIANCE_AUDIT', zh: '合规', en: 'Split' },
  { code: 'R19', id: 'R19_SURCHARGE_AND_INSURANCE_AUDIT', zh: '附加费', en: 'Surchg' },
  { code: 'R20', id: 'R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT', zh: '拖查验', en: 'Truck/Exam' },
] as const

interface FindingsInspectorProps {
  locale: Locale
  report: AuditReport
  shipment?: ShipmentContext
  billItems?: BillLineItem[]
  selectedLineId: string | null
  onClearSelectedLine?: () => void
  findingDecisions?: FindingDecisionMap
  waivedCount?: number
  pendingEvidenceCount?: number
  waivedAmountMinor?: number
  onUpdateDecision?: (findingId: string, decision: FindingDecision) => void
  onResetDecisions?: () => void
  onLocateLine: (lineItemId: string) => void
  onApplyQuickFix?: (finding: AuditFinding) => void
  onApplyAllQuickFixes?: () => void
  canUndoFix?: boolean
  onUndoFix?: () => void
  r8Bypassed?: boolean
  r8HasHistoricalMatch?: boolean
  onToggleR8Bypass?: () => void
  ddResult?: DDCalculationResult | null
  onOpenDDWorkbench?: () => void
  activePolicyCount?: number
  onOpenPolicies?: () => void
  disabledRuleIds?: string[]
  customThresholdCount?: number
  onOpenRuleEngine?: () => void
}

export function FindingsInspector({
  locale,
  report,
  shipment,
  billItems,
  selectedLineId,
  onClearSelectedLine,
  findingDecisions,
  waivedCount = 0,
  pendingEvidenceCount = 0,
  waivedAmountMinor = 0,
  onUpdateDecision,
  onResetDecisions,
  onLocateLine,
  onApplyQuickFix,
  onApplyAllQuickFixes,
  canUndoFix = false,
  onUndoFix,
  r8Bypassed = false,
  r8HasHistoricalMatch = false,
  onToggleR8Bypass,
  ddResult = null,
  onOpenDDWorkbench,
  activePolicyCount = 0,
  onOpenPolicies,
  disabledRuleIds = [],
  customThresholdCount = 0,
  onOpenRuleEngine,
}: FindingsInspectorProps) {
  const t = UI_TEXT[locale]
  const [severityFilter, setSeverityFilter] = useState<'all' | AuditSeverity>('all')
  const [ruleFilter, setRuleFilter] = useState<string | null>(null)
  const [showMatrix, setShowMatrix] = useState(true)
  const [onlySelectedLine, setOnlySelectedLine] = useState(false)
  const [copiedFindingId, setCopiedFindingId] = useState<string | null>(null)
  const disabledRuleSet = useMemo(() => new Set(disabledRuleIds), [disabledRuleIds])

  useEffect(() => {
    setOnlySelectedLine(false)
  }, [selectedLineId])

  const selectedLineItem = useMemo(
    () => (selectedLineId ? billItems?.find((b) => b.id === selectedLineId) ?? null : null),
    [selectedLineId, billItems],
  )

  const selectedLineHitCount = useMemo(
    () =>
      selectedLineId
        ? report.findings.filter((f) => f.lineItemId === selectedLineId).length
        : 0,
    [report.findings, selectedLineId],
  )

  const activeRuleMeta = useMemo(
    () => (ruleFilter ? RULE_MATRIX.find((r) => r.id === ruleFilter) ?? null : null),
    [ruleFilter],
  )

  const handleCopyFinding = (finding: AuditFinding) => {
    const lineName = billItems?.find((b) => b.id === finding.lineItemId)?.rawName
    const text = formatSingleFindingDisputeSnippet(
      finding,
      report.settlementCurrency,
      locale,
      shipment?.shipmentRef,
      lineName,
    )
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {})
    }
    setCopiedFindingId(finding.id)
    window.setTimeout(() => {
      setCopiedFindingId((prev) => (prev === finding.id ? null : prev))
    }, 1600)
  }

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
    const byRule = ruleFilter ? bySev.filter((f) => f.ruleId === ruleFilter) : bySev
    const base =
      onlySelectedLine && selectedLineId
        ? byRule.filter((f) => f.lineItemId === selectedLineId)
        : byRule

    const rank: Record<AuditSeverity, number> = { error: 0, warning: 1, advisory: 2 }
    return [...base].sort((a, b) => {
      if (selectedLineId && !onlySelectedLine) {
        const aHit = a.lineItemId === selectedLineId ? 0 : 1
        const bHit = b.lineItemId === selectedLineId ? 0 : 1
        if (aHit !== bHit) return aHit - bHit
      }
      return rank[a.severity] - rank[b.severity]
    })
  }, [report.findings, severityFilter, ruleFilter, selectedLineId, onlySelectedLine])

  const fixableCount = useMemo(() => {
    if (!shipment || !billItems) return 0
    return getFixableFindings(report.findings, shipment, billItems).length
  }, [report.findings, shipment, billItems])

  const r8HitCount = ruleHitMap.get('R8_PRIOR_LEDGER_DUP')?.count ?? 0



  return (
    <aside className="flex flex-col gap-3.5">
      <div className="flex flex-col overflow-hidden rounded-lg border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="border-b border-zinc-200/90 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold tracking-tight text-zinc-950">
                {t.inspectorTitle}
              </h2>
              <span className="num-tabular shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-700">
                {filteredFindings.length}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {onOpenRuleEngine && (
                <button
                  type="button"
                  onClick={onOpenRuleEngine}
                  className={`inline-flex h-6.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-1.5 text-[11px] font-medium transition ${
                    disabledRuleIds.length > 0 || customThresholdCount > 0
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950'
                  }`}
                >
                  <Sliders className="h-3 w-3" />
                  {locale === 'zh' ? '规则与阈值' : 'Tune Rules'}
                </button>
              )}
              {onOpenPolicies && (
                <button
                  type="button"
                  onClick={onOpenPolicies}
                  className={`inline-flex h-6.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded border px-1.5 text-[11px] font-medium transition ${
                    activePolicyCount > 0
                      ? 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  {activePolicyCount > 0
                    ? locale === 'zh'
                      ? `红线 ${activePolicyCount}`
                      : `${activePolicyCount} Pol`
                    : locale === 'zh'
                      ? '+ 红线'
                      : '+ Pol'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMatrix((v) => !v)}
                title={locale === 'zh' ? '展开或折叠 R1–R20 规则覆盖状态' : 'Toggle R1–R20 rule matrix'}
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-zinc-200 bg-zinc-50 px-1.5 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-100"
              >
                <ShieldCheck className="h-3 w-3 text-zinc-500" />
                {ruleHitMap.size}/20
              </button>
              {canUndoFix && onUndoFix && (
                <button
                  type="button"
                  onClick={onUndoFix}
                  className="inline-flex h-6.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  {locale === 'zh' ? '撤回' : 'Undo'}
                </button>
              )}
            </div>
          </div>

          {/* Signal-First Live R1-R20 Rule Coverage Strip: Active Hits Prominent + Passed Quietly Summarized */}
          {showMatrix && (() => {
            const activeOrDisabled = RULE_MATRIX.filter(
              (r) => disabledRuleSet.has(r.id) || ruleHitMap.has(r.id),
            )
            const passedRules = RULE_MATRIX.filter(
              (r) => !disabledRuleSet.has(r.id) && !ruleHitMap.has(r.id),
            )
            return (
              <div className="mt-2 space-y-1">
                {activeOrDisabled.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {activeOrDisabled.map((r) => {
                      const isDisabled = disabledRuleSet.has(r.id)
                      const hit = isDisabled ? undefined : ruleHitMap.get(r.id)
                      const selected = ruleFilter === r.id
                      const cls = isDisabled
                        ? 'border-dashed border-zinc-200 bg-zinc-50 text-zinc-400 line-through'
                        : hit?.worst === 'error'
                          ? selected
                            ? 'border-red-700 bg-red-700 text-white'
                            : 'border-red-200 bg-red-50/90 text-red-700 hover:bg-red-100'
                          : hit?.worst === 'warning'
                            ? selected
                              ? 'border-amber-700 bg-amber-700 text-white'
                              : 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100'
                            : selected
                              ? 'border-zinc-800 bg-zinc-800 text-white'
                              : 'border-zinc-300 bg-zinc-100 text-zinc-700 hover:bg-zinc-200'

                      return (
                        <button
                          key={r.id}
                          type="button"
                          disabled={!hit}
                          onClick={() => setRuleFilter((prev) => (prev === r.id ? null : r.id))}
                          title={
                            isDisabled
                              ? `${r.code} (${locale === 'zh' ? r.zh : r.en}): ${locale === 'zh' ? '已停用' : 'Disabled'}`
                              : `${r.code} (${locale === 'zh' ? r.zh : r.en}): ${hit?.count ?? 0} hit(s)`
                          }
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] leading-tight font-medium transition ${
                            hit ? 'cursor-pointer' : 'cursor-default'
                          } ${cls}`}
                        >
                          <span>
                            {r.code}·{locale === 'zh' ? r.zh : r.en}
                          </span>
                          <span className="font-semibold">
                            {isDisabled ? (locale === 'zh' ? '关' : 'OFF') : hit?.count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {passedRules.length > 0 && (
                  <p className="text-[10.5px] leading-snug text-zinc-400">
                    <span className="mr-1 font-medium text-emerald-700/80">
                      {locale === 'zh' ? `✓ 通过 (${passedRules.length}):` : `✓ Pass (${passedRules.length}):`}
                    </span>
                    {passedRules.map((r, idx) => (
                      <span key={r.id} title={`${r.code} (${locale === 'zh' ? r.zh : r.en}): PASS`}>
                        {idx > 0 ? ' · ' : ''}
                        {r.code}·{locale === 'zh' ? r.zh : r.en}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            )
          })()}

          <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
            <div className="flex flex-wrap gap-1">
              {(['all', 'error', 'warning', 'advisory'] as const).map((level) => {
                const active = severityFilter === level
                const count =
                  level === 'all' ? report.findings.length : report.counts[level]
                const shortLabel =
                  level === 'all'
                    ? t.filterAll
                    : locale === 'zh'
                      ? level === 'error'
                        ? '硬性'
                        : level === 'warning'
                          ? '预警'
                          : '参考'
                      : SEVERITY_LABELS[locale][level]
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setSeverityFilter(level)}
                    className={`num-tabular h-6.5 cursor-pointer rounded border px-1.5 text-[11px] font-medium transition ${
                      active
                        ? 'border-zinc-950 bg-zinc-950 text-white'
                        : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950'
                    }`}
                  >
                    {shortLabel} {count}
                  </button>
                )
              })}
            </div>

            {onApplyAllQuickFixes && fixableCount >= 2 && (
              <button
                type="button"
                onClick={onApplyAllQuickFixes}
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-zinc-950 px-2 text-[11px] font-medium text-white transition hover:bg-zinc-800"
              >
                <Wrench className="h-3 w-3" />
                {locale === 'zh' ? `一键修正 (${fixableCount})` : `Fix All (${fixableCount})`}
              </button>
            )}
          </div>

          {/* Auditor Waiver / Pending-Evidence Summary Strip */}
          {(waivedCount > 0 || pendingEvidenceCount > 0) && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-700">
              <span className="num-tabular font-medium">
                {locale === 'zh'
                  ? `已核准放行 ${waivedCount} 项${pendingEvidenceCount > 0 ? ` · 待补证 ${pendingEvidenceCount} 项` : ''}${waivedAmountMinor > 0 ? `（调减核减额 ${formatMoney(waivedAmountMinor, report.settlementCurrency)}）` : ''}`
                  : `${waivedCount} waived${pendingEvidenceCount > 0 ? ` · ${pendingEvidenceCount} pending` : ''}${waivedAmountMinor > 0 ? ` (${formatMoney(waivedAmountMinor, report.settlementCurrency)} adjusted)` : ''}`}
              </span>
              {onResetDecisions && (
                <button
                  type="button"
                  onClick={onResetDecisions}
                  className="cursor-pointer whitespace-nowrap font-semibold text-zinc-900 underline underline-offset-2"
                >
                  {locale === 'zh' ? '全部恢复核减' : 'Reset All'}
                </button>
              )}
            </div>
          )}

          {/* Active Selected-Row / Active Rule-Filter Focus Strip */}
          {(selectedLineId || activeRuleMeta) && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-[11px] text-zinc-700">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {selectedLineId && (
                  <span className="truncate font-medium text-zinc-900">
                    {locale === 'zh'
                      ? `选中行：${selectedLineItem?.rawName || '未命名费用'} (${selectedLineHitCount} 项异常)`
                      : `Row: ${selectedLineItem?.rawName || 'Untitled'} (${selectedLineHitCount} hit${selectedLineHitCount === 1 ? '' : 's'})`}
                  </span>
                )}
                {activeRuleMeta && (
                  <span className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-800">
                    {activeRuleMeta.code}·{locale === 'zh' ? activeRuleMeta.zh : activeRuleMeta.en}
                    <button
                      type="button"
                      onClick={() => setRuleFilter(null)}
                      aria-label={locale === 'zh' ? '清除规则筛选' : 'Clear rule filter'}
                      className="cursor-pointer text-zinc-400 hover:text-zinc-900"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {selectedLineId && selectedLineHitCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setOnlySelectedLine((v) => !v)}
                    className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                      onlySelectedLine
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100'
                    }`}
                  >
                    {onlySelectedLine
                      ? locale === 'zh'
                        ? '看全部'
                        : 'Show All'
                      : locale === 'zh'
                        ? '仅看该行'
                        : 'Only Row'}
                  </button>
                )}
                {selectedLineId && onClearSelectedLine && (
                  <button
                    type="button"
                    onClick={onClearSelectedLine}
                    aria-label={locale === 'zh' ? '取消选中行' : 'Clear row selection'}
                    className="inline-flex cursor-pointer items-center gap-0.5 text-zinc-500 hover:text-zinc-900"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Contextual R8 Prior-Ledger Self-Match Control Banner */}
          {onToggleR8Bypass && (r8HasHistoricalMatch || r8HitCount > 0) && (
            <div
              className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
                r8Bypassed
                  ? 'border-zinc-200 bg-zinc-50 text-zinc-600'
                  : 'border-red-200 bg-red-50/70 text-red-800'
              }`}
            >
              <span className="font-medium">
                {r8Bypassed
                  ? locale === 'zh'
                    ? '已跳过本地台账同单号自撞（还原逐项核查结果）'
                    : 'Skipped same-ref ledger self-match for clean audit view'
                  : locale === 'zh'
                    ? `R8 命中台账同单号历史归档 (${r8HitCount} 项)`
                    : `R8 matched archived ledger ref (${r8HitCount} hit(s))`}
              </span>
              <button
                type="button"
                onClick={onToggleR8Bypass}
                className="cursor-pointer whitespace-nowrap font-semibold text-zinc-900 underline underline-offset-2"
              >
                {r8Bypassed
                  ? locale === 'zh'
                    ? '开启 R8 跨月拦截'
                    : 'Enable R8 Check'
                  : locale === 'zh'
                    ? '本次忽略历史比对'
                    : 'Ignore Prior Match'}
              </button>
            </div>
          )}
        </div>

        <div className="max-h-[640px] divide-y divide-zinc-100 overflow-y-auto">
          {filteredFindings.length === 0 ? (
            report.findings.length > 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-xs font-semibold text-zinc-800">
                  {locale === 'zh'
                    ? `当前筛选条件下暂无匹配异常（全单共 ${report.findings.length} 项）`
                    : `No findings match active filters (${report.findings.length} total)`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSeverityFilter('all')
                    setRuleFilter(null)
                    setOnlySelectedLine(false)
                  }}
                  className="mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition hover:border-zinc-900 hover:bg-zinc-50"
                >
                  {locale === 'zh' ? '清除全部筛选' : 'Clear All Filters'}
                </button>
              </div>
            ) : (
              <div className="px-5 py-12 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-zinc-300" />
                <p className="mt-2.5 text-sm font-semibold text-zinc-900">{t.noFindingsTitle}</p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500">{t.noFindingsDesc}</p>
              </div>
            )
          ) : (
            filteredFindings.map((finding) => {
              const isFocused = selectedLineId === finding.lineItemId
              const decision = getEffectiveDecision(findingDecisions, finding.id)
              const isWaived = decision.status === 'waive'
              const isPendingEvidence = decision.status === 'pending_evidence'
              const styles =
                finding.severity === 'error'
                  ? {
                      badge: 'bg-red-50 text-red-700 border-red-200',
                      icon: <AlertOctagon className="h-3.5 w-3.5 text-red-600" />,
                      amount: 'text-red-700',
                    }
                  : finding.severity === 'warning'
                    ? {
                        badge: 'bg-amber-50 text-amber-800 border-amber-200',
                        icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />,
                        amount: 'text-amber-800',
                      }
                    : {
                        badge: 'bg-zinc-100 text-zinc-700 border-zinc-200',
                        icon: <Info className="h-3.5 w-3.5 text-zinc-500" />,
                        amount: 'text-zinc-700',
                      }

              return (
                <article
                  key={finding.id}
                  onClick={() => onLocateLine(finding.lineItemId)}
                  className={`cursor-pointer border-l-2 p-3.5 transition ${
                    isWaived
                      ? 'border-l-zinc-300 bg-zinc-50/50 opacity-80'
                      : isPendingEvidence
                        ? 'border-l-amber-400 bg-amber-50/20'
                        : isFocused
                          ? 'border-l-zinc-900 bg-zinc-50'
                          : 'border-l-transparent bg-white hover:bg-zinc-50/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {styles.icon}
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${styles.badge}`}
                      >
                        {CATEGORY_LABELS[locale][finding.category]}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {finding.ruleId}
                      </span>
                      {isWaived && (
                        <span className="rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700">
                          {locale === 'zh' ? '已核准放行' : 'Waived'}
                        </span>
                      )}
                      {isPendingEvidence && (
                        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          {locale === 'zh' ? '待补凭证' : 'Pending Info'}
                        </span>
                      )}
                    </div>

                    {finding.disputedAmountMinor > 0 && (
                      <span
                        className={`num-tabular shrink-0 text-[13px] font-semibold ${
                          isWaived ? 'text-zinc-400 line-through' : styles.amount
                        }`}
                      >
                        {finding.isAdvisory ? t.advisoryAmount : t.disputableAmount}{' '}
                        {formatMoney(finding.disputedAmountMinor, report.settlementCurrency)}
                      </span>
                    )}
                  </div>

                  <h3 className={`mt-1.5 text-[13px] font-semibold leading-snug ${isWaived ? 'text-zinc-500 line-through' : 'text-zinc-950'}`}>
                    {locale === 'zh' ? finding.titleZh : finding.titleEn}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                    {locale === 'zh' ? finding.detailZh : finding.detailEn}
                  </p>

                  {onUpdateDecision && (isWaived || isPendingEvidence) && (
                    <div className="mt-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        value={decision.note ?? ''}
                        onChange={(e) =>
                          onUpdateDecision(finding.id, {
                            ...decision,
                            note: e.target.value,
                          })
                        }
                        placeholder={
                          isWaived
                            ? locale === 'zh'
                              ? '填写放行依据（如：业务总监邮件特批旺季临时加费）'
                              : 'Approval note (e.g. Ops Director email pre-approved PSS)'
                            : locale === 'zh'
                              ? '填写待补证备注（如：待货代提供船东原始水单）'
                              : 'Pending note (e.g. awaiting carrier official receipt)'
                        }
                        className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-800 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isWaived && onApplyQuickFix && shipment && billItems && (() => {
                        const fix = getQuickFixSuggestion(finding, shipment, billItems)
                        if (!fix) return null
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onApplyQuickFix(finding)
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-300 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-800 transition hover:bg-zinc-100"
                          >
                            <Wrench className="h-3 w-3 text-zinc-500" />
                            {locale === 'zh' ? fix.labelZh : fix.labelEn}
                          </button>
                        )
                      })()}

                      {onUpdateDecision && (
                        isWaived || isPendingEvidence ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onUpdateDecision(finding.id, { status: 'dispute' })
                            }}
                            className="cursor-pointer rounded border border-zinc-300 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100"
                          >
                            {locale === 'zh' ? '恢复核减' : 'Restore Dispute'}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onUpdateDecision(finding.id, { status: 'waive', note: decision.note })
                              }}
                              className="cursor-pointer rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:border-zinc-400 hover:text-zinc-950"
                            >
                              {locale === 'zh' ? '认可放行' : 'Waive'}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onUpdateDecision(finding.id, {
                                  status: 'pending_evidence',
                                  note: decision.note,
                                })
                              }}
                              className="cursor-pointer rounded border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:border-amber-400 hover:text-amber-800"
                            >
                              {locale === 'zh' ? '待补证' : 'Hold'}
                            </button>
                          </>
                        )
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleCopyFinding(finding)
                        }}
                        title={
                          locale === 'zh'
                            ? '复制该条异常的核对沟通话术，可直接发微信/邮件给货代'
                            : 'Copy a ready-to-send dispute snippet for this finding'
                        }
                        className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition ${
                          copiedFindingId === finding.id
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                            : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-950'
                        }`}
                      >
                        {copiedFindingId === finding.id ? (
                          <>
                            <Check className="h-3 w-3" />
                            {locale === 'zh' ? '已复制' : 'Copied'}
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            {locale === 'zh' ? '复制话术' : 'Copy'}
                          </>
                        )}
                      </button>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900">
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

      {/* Linked D&D Engine Preview Card */}
      {ddResult && (
        <section className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 text-zinc-100">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-zinc-400" />
              <h3 className="text-xs font-semibold text-white">{t.ddPreviewTitle}</h3>
            </div>
            <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-300">
              {ddResult.currency} · {ddResult.mode === 'combined' ? 'Combined' : 'Separate'}
            </span>
          </div>

          <p className="mt-1 text-[11px] text-zinc-400">
            {locale === 'zh'
              ? '已与 D&D 逐日核查台实时同步，可展开逐日日历与不可抗力抗辩模拟器。'
              : 'Synced live with the D&D Verifier — open the full day-by-day timeline to toggle dispute days.'}
          </p>

          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-md border border-zinc-800/80 bg-zinc-900/80 p-2.5">
              <p className="text-[11px] text-zinc-400">{t.ddBilled}</p>
              <p className="num-tabular mt-0.5 font-semibold text-white">
                {ddResult.billedTotalMinor !== undefined
                  ? formatMoney(ddResult.billedTotalMinor, ddResult.currency)
                  : '—'}
              </p>
            </div>
            <div className="rounded-md border border-zinc-800/80 bg-zinc-900/80 p-2.5">
              <p className="text-[11px] text-zinc-400">{t.ddStrict}</p>
              <p className="num-tabular mt-0.5 font-semibold text-amber-300">
                {formatMoney(ddResult.strictTotalMinor, ddResult.currency)}
              </p>
            </div>
            <div className="rounded-md border border-zinc-800/80 bg-zinc-900/80 p-2.5">
              <p className="text-[11px] text-zinc-400">{t.ddAudited}</p>
              <p className="num-tabular mt-0.5 font-semibold text-zinc-200">
                {formatMoney(ddResult.auditedTotalMinor, ddResult.currency)}
              </p>
            </div>
            <div className="rounded-md border border-zinc-700 bg-zinc-900 p-2.5">
              <p className="text-[11px] text-zinc-400">{t.ddOvercharge}</p>
              <p className="num-tabular mt-0.5 font-semibold text-emerald-400">
                {ddResult.overchargeVsBilledMinor !== undefined
                  ? formatMoney(ddResult.overchargeVsBilledMinor, ddResult.currency)
                  : '—'}
              </p>
            </div>
          </div>

          {ddResult.demurrageSummary && ddResult.detentionSummary && (
            <p className="num-tabular mt-3 text-[11px] text-zinc-400">
              {t.ddDaysSummary}:{' '}
              <span className="font-medium text-zinc-200">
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
              className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-white px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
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
