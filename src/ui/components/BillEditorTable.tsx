import { Suspense, lazy, useMemo, useState } from 'react'
import { ClipboardPaste, FileSpreadsheet, GitCompareArrows, Plus } from 'lucide-react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import {
  clampSafeNumber,
  EXTREME_LIMITS,
  validateBillLineGuardrails,
  type InputGuardrailIssue,
} from '@/domain/audit/inputGuardrails'
import type {
  AuditReport,
  BillLineItem,
  LineAuditSummary,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { formatMoney, fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
import type { LedgerRecord } from '@/storage/auditLedger'
import type { RevisionBaselineSnapshot } from './RevisionDiffPanel'
import { EmptyBillOnboarding } from './bill/EmptyBillOnboarding'
import { BillFilterSubBar } from './bill/BillFilterSubBar'
import { BillTableRow } from './bill/BillTableRow'
import { QuoteBaselineTable } from './bill/QuoteBaselineTable'
import { UI_TEXT, type Locale } from '../i18n'

const RevisionDiffPanel = lazy(() =>
  import('./RevisionDiffPanel').then((m) => ({ default: m.RevisionDiffPanel })),
)

interface BillEditorTableProps {
  locale: Locale
  activeTab: 'bill' | 'quote' | 'diff'
  onTabChange: (tab: 'bill' | 'quote' | 'diff') => void
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
  report: AuditReport
  selectedLineId: string | null
  onSelectLine: (id: string | null) => void
  onChangeBillItems: (items: BillLineItem[]) => void
  onChangeQuoteItems: (items: QuoteBaselineItem[]) => void
  onOpenPasteModal: (target: 'bill' | 'quote') => void
  onOpenFileModal: (target: 'bill' | 'quote') => void
  rulesPack?: RulesPack
  contractRateCards?: ContractRateCard[]
  onSaveAsRateCard?: (name: string, items: QuoteBaselineItem[]) => void
  onQuickBlockLine?: (item: BillLineItem, canonicalId: string | null) => void
  onLearnChargeAlias?: (canonicalId: string, rawAlias: string) => void
  revisionBaseline?: RevisionBaselineSnapshot | null
  ledgerRecords?: LedgerRecord[]
  onLockCurrentAsBaseline?: () => void
  onSelectLedgerAsBaseline?: (record: LedgerRecord) => void
  onLoadDemoBaitAndSwitch?: () => void
  onClearRevisionBaseline?: () => void
}

function getWorstSeverity(summary?: LineAuditSummary): 'error' | 'warning' | 'advisory' | 'clean' {
  if (!summary || summary.findings.length === 0) return 'clean'
  if (summary.findings.some((f) => f.severity === 'error')) return 'error'
  if (summary.findings.some((f) => f.severity === 'warning')) return 'warning'
  return 'advisory'
}

export function BillEditorTable({
  locale,
  activeTab,
  onTabChange,
  shipment,
  billItems,
  quoteItems,
  report,
  selectedLineId,
  onSelectLine,
  onChangeBillItems,
  onChangeQuoteItems,
  onOpenPasteModal,
  onOpenFileModal,
  rulesPack,
  contractRateCards = [],
  onSaveAsRateCard,
  onQuickBlockLine,
  onLearnChargeAlias,
  revisionBaseline = null,
  ledgerRecords = [],
  onLockCurrentAsBaseline,
  onSelectLedgerAsBaseline,
  onLoadDemoBaitAndSwitch,
  onClearRevisionBaseline,
}: BillEditorTableProps) {
  const t = UI_TEXT[locale]
  const taxonomy = rulesPack?.taxonomy ?? DEFAULT_RULES_PACK.taxonomy
  const normalizer = useMemo(() => new ChargeNormalizer(taxonomy), [taxonomy])
  const [blockedLineId, setBlockedLineId] = useState<string | null>(null)
  const [learningLineId, setLearningLineId] = useState<string | null>(null)
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const summaryByLineId = useMemo(
    () => new Map(report.lineSummaries.map((s) => [s.lineItemId, s])),
    [report.lineSummaries],
  )

  const flaggedBillCount = useMemo(
    () => billItems.filter((item) => getWorstSeverity(summaryByLineId.get(item.id)) !== 'clean').length,
    [billItems, summaryByLineId],
  )

  const visibleBillItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return billItems.filter((item) => {
      const summary = summaryByLineId.get(item.id)
      if (onlyFlagged && getWorstSeverity(summary) === 'clean') return false
      if (!q) return true
      return (
        item.rawName.toLowerCase().includes(q) ||
        item.currency.toLowerCase().includes(q) ||
        (summary?.canonicalId?.toLowerCase().includes(q) ?? false) ||
        (summary?.canonicalNameZh?.toLowerCase().includes(q) ?? false) ||
        (summary?.canonicalNameEn?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [billItems, onlyFlagged, searchQuery, summaryByLineId])

  const glossaryOptions = useMemo(() => {
    const set = new Set<string>()
    for (const c of taxonomy.charges) {
      set.add(locale === 'zh' ? c.nameZh : c.nameEn)
      if (c.aliases[0]) set.add(c.aliases[0])
    }
    return Array.from(set)
  }, [taxonomy.charges, locale])

  const lineGuardrailsById = useMemo(() => {
    const map = new Map<string, InputGuardrailIssue[]>()
    for (const item of billItems) {
      const list = validateBillLineGuardrails(item, shipment, rulesPack ?? DEFAULT_RULES_PACK)
      if (list.length > 0) map.set(item.id, list)
    }
    return map
  }, [billItems, shipment, rulesPack])

  const guardrailAlertCount = useMemo(() => {
    let count = 0
    for (const list of lineGuardrailsById.values()) {
      count += list.filter((i) => i.severity === 'error' || i.severity === 'warning').length
    }
    return count
  }, [lineGuardrailsById])

  const handleUpdateBill = (id: string, patch: Partial<BillLineItem>, autoRecalcOrig = false) => {
    onChangeBillItems(
      billItems.map((item) => {
        if (item.id !== id) return item
        const next: BillLineItem = { ...item, ...patch }

        if ('unitPrice' in patch) {
          next.unitPrice = clampSafeNumber(patch.unitPrice ?? 0, { min: -EXTREME_LIMITS.MAX_SAFE_AMOUNT, max: EXTREME_LIMITS.MAX_SAFE_AMOUNT })
        }
        if ('quantity' in patch) {
          next.quantity = clampSafeNumber(patch.quantity ?? 0, { min: -EXTREME_LIMITS.MAX_SAFE_QUANTITY, max: EXTREME_LIMITS.MAX_SAFE_QUANTITY * 10 })
        }
        if ('billedAmount' in patch) {
          next.billedAmount = clampSafeNumber(patch.billedAmount ?? 0, { min: -EXTREME_LIMITS.MAX_SAFE_AMOUNT * 10, max: EXTREME_LIMITS.MAX_SAFE_AMOUNT * 10 })
        }
        if ('billedFxRate' in patch && patch.billedFxRate !== undefined) {
          next.billedFxRate = clampSafeNumber(patch.billedFxRate, { min: 0, max: EXTREME_LIMITS.MAX_FX_RATE })
        }
        if (next.currency === shipment.settlementCurrency) next.billedFxRate = undefined
        if (autoRecalcOrig && next.unit !== 'percentage') {
          next.billedAmount = fromMinor(
            multiplyMinorByQuantity(toMinor(next.unitPrice || 0, next.currency), next.quantity || 0),
            next.currency,
          )
        }
        const affectsSettlement =
          'unitPrice' in patch || 'quantity' in patch || 'currency' in patch || 'billedAmount' in patch || 'billedFxRate' in patch || 'unit' in patch
        if (affectsSettlement && !('billedSettlementAmount' in patch)) next.billedSettlementAmount = undefined
        return next
      }),
    )
  }

  const handleAddBillRow = () => {
    const newRow: BillLineItem = {
      id: `bill-${Date.now()}`,
      rawName: '',
      currency: shipment.settlementCurrency,
      unitPrice: 0,
      quantity: 1,
      unit: shipment.transportMode === 'LCL' ? 'per_cbm' : 'per_bl',
      billedAmount: 0,
    }
    onChangeBillItems([...billItems, newRow])
  }

  const handleDeleteBillRow = (id: string) => {
    onChangeBillItems(billItems.filter((item) => item.id !== id))
    if (selectedLineId === id) onSelectLine(null)
  }

  const handleAddQuoteRow = () => {
    const newRow: QuoteBaselineItem = {
      id: `quote-${Date.now()}`,
      rawName: '',
      currency: shipment.settlementCurrency,
      unitPrice: 0,
      quantity: 1,
      unit: shipment.transportMode === 'LCL' ? 'per_cbm' : 'per_bl',
    }
    onChangeQuoteItems([...quoteItems, newRow])
  }

  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <datalist id="freightlint-charge-glossary">
        {glossaryOptions.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>

      {/* Single-Row Institutional Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/90 px-4 py-2.5">
        <div className="flex items-center gap-0.5 rounded-md bg-zinc-100/90 p-0.5">
          <button
            type="button"
            onClick={() => onTabChange('bill')}
            className={`cursor-pointer whitespace-nowrap rounded px-3 py-1.5 text-[13px] font-medium transition ${
              activeTab === 'bill'
                ? 'bg-white font-semibold text-zinc-950 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950'
            }`}
          >
            {t.billTab} ({billItems.length})
          </button>
          <button
            type="button"
            onClick={() => onTabChange('quote')}
            className={`cursor-pointer whitespace-nowrap rounded px-3 py-1.5 text-[13px] font-medium transition ${
              activeTab === 'quote'
                ? 'bg-white font-semibold text-zinc-950 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950'
            }`}
          >
            {t.quoteTab} ({quoteItems.length})
          </button>
          <button
            type="button"
            onClick={() => onTabChange('diff')}
            className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 text-[13px] font-medium transition ${
              activeTab === 'diff'
                ? 'bg-white font-semibold text-zinc-950 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '版本复核' : 'Rev Diff'}
            {revisionBaseline && <span className="h-1.5 w-1.5 rounded-full bg-red-600" />}
          </button>
        </div>

        {activeTab !== 'diff' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenFileModal(activeTab)}
              title={locale === 'zh' ? '导入 Excel / CSV / 文字型 PDF 对账单' : 'Import Excel / CSV / PDF'}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
              {t.importFileBtn}
            </button>
            <button
              type="button"
              onClick={() => onOpenPasteModal(activeTab)}
              title={locale === 'zh' ? '粘贴微信 / 邮件 / Excel 文本明细' : 'Paste WeChat / Email / Excel text'}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-zinc-500" />
              {t.pasteTextBtn}
            </button>
            <button
              type="button"
              onClick={activeTab === 'bill' ? handleAddBillRow : handleAddQuoteRow}
              className="inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-zinc-950 px-3 text-xs font-medium text-white transition hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.addRowBtn}
            </button>
          </div>
        )}
      </div>

      {/* Slim Contextual Filter, Search & Guardrail Sub-Bar */}
      {activeTab === 'bill' && (
        <BillFilterSubBar
          locale={locale}
          totalCount={billItems.length}
          flaggedCount={flaggedBillCount}
          guardrailAlertCount={guardrailAlertCount}
          onlyFlagged={onlyFlagged}
          searchQuery={searchQuery}
          onToggleOnlyFlagged={() => setOnlyFlagged((v) => !v)}
          onChangeSearchQuery={setSearchQuery}
        />
      )}

      {/* Invoice Revision Diff Tab (v1 -> v2, lazy-loaded) */}
      {activeTab === 'diff' && (
        <Suspense
          fallback={
            <div className="px-6 py-10 text-center text-xs text-zinc-500">
              {locale === 'zh' ? '正在加载版本复核引擎...' : 'Loading revision diff engine...'}
            </div>
          }
        >
          <RevisionDiffPanel
            locale={locale}
            shipment={shipment}
            currentBillItems={billItems}
            currentReport={report}
            baselineSnapshot={revisionBaseline}
            ledgerRecords={ledgerRecords}
            rulesPack={rulesPack ?? DEFAULT_RULES_PACK}
            onLockCurrentAsBaseline={() => onLockCurrentAsBaseline?.()}
            onSelectLedgerAsBaseline={(rec) => onSelectLedgerAsBaseline?.(rec)}
            onLoadDemoBaitAndSwitch={() => onLoadDemoBaitAndSwitch?.()}
            onClearBaseline={() => onClearRevisionBaseline?.()}
            onOpenImportV2File={() => onOpenFileModal('bill')}
          />
        </Suspense>
      )}

      {/* Bill Table */}
      {activeTab === 'bill' && (
        <div className="overflow-x-auto">
          {billItems.length === 0 ? (
            <EmptyBillOnboarding
              locale={locale}
              onOpenFileModal={() => onOpenFileModal('bill')}
              onOpenPasteModal={() => onOpenPasteModal('bill')}
              onAddManualRow={handleAddBillRow}
            />
          ) : (
            <table className="w-full min-w-[740px] border-collapse text-left text-[13px]">
              <thead className="sticky top-0 z-10 border-b border-zinc-200 bg-zinc-50/95 text-xs text-zinc-500 backdrop-blur-xs">
                <tr>
                  <th className="min-w-[132px] whitespace-nowrap px-2 py-2.5 font-medium">{t.colChargeName}</th>
                  <th className="w-[58px] whitespace-nowrap px-0.5 py-2.5 font-medium">{t.colCurrency}</th>
                  <th className="w-[62px] whitespace-nowrap px-0.5 py-2.5 text-right font-medium">{t.colUnitPrice}</th>
                  <th className="w-[40px] whitespace-nowrap px-0.5 py-2.5 text-right font-medium">{t.colQty}</th>
                  <th className="w-[90px] whitespace-nowrap px-0.5 py-2.5 font-medium">{t.colUnit}</th>
                  <th className="w-[62px] whitespace-nowrap px-0.5 py-2.5 text-right font-medium">{t.colBilledOrig}</th>
                  <th className="w-[48px] whitespace-nowrap px-0.5 py-2.5 text-right font-medium">{t.colFx}</th>
                  <th className="w-[90px] whitespace-nowrap px-1.5 py-2.5 text-right font-medium">{t.colSettlement}</th>
                  <th className="w-[92px] whitespace-nowrap px-1 py-2.5 font-medium">{t.colStatus}</th>
                  <th className="w-12 px-1 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visibleBillItems.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-xs text-zinc-500">
                      <span>
                        {locale === 'zh'
                          ? '当前筛选条件下暂无匹配的费用行。'
                          : 'No bill lines match the current filter.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setOnlyFlagged(false)
                          setSearchQuery('')
                        }}
                        className="ml-2 cursor-pointer font-semibold text-zinc-900 underline underline-offset-2 hover:text-zinc-700"
                      >
                        {locale === 'zh' ? '清除筛选' : 'Clear filters'}
                      </button>
                    </td>
                  </tr>
                ) : (
                  visibleBillItems.map((item, idx) => {
                    const summary = summaryByLineId.get(item.id)
                    return (
                      <BillTableRow
                        key={item.id}
                        locale={locale}
                        item={item}
                        shipment={shipment}
                        settlementCurrency={report.settlementCurrency}
                        summary={summary}
                        severity={getWorstSeverity(summary)}
                        isSelected={selectedLineId === item.id}
                        isBlockedFlash={blockedLineId === item.id}
                        isLearningAlias={learningLineId === item.id}
                        rowGuardrails={lineGuardrailsById.get(item.id) ?? []}
                        taxonomy={taxonomy}
                        onSelect={() => onSelectLine(item.id)}
                        onUpdate={(patch, recalc) => handleUpdateBill(item.id, patch, recalc)}
                        onDelete={() => handleDeleteBillRow(item.id)}
                        onEnterAddRow={
                          idx === visibleBillItems.length - 1 ? handleAddBillRow : undefined
                        }
                        onQuickBlock={
                          onQuickBlockLine
                            ? () => {
                                onQuickBlockLine(item, summary?.canonicalId ?? null)
                                setBlockedLineId(item.id)
                                setTimeout(
                                  () => setBlockedLineId((prev) => (prev === item.id ? null : prev)),
                                  1800,
                                )
                              }
                            : undefined
                        }
                        onStartLearnAlias={
                          onLearnChargeAlias ? () => setLearningLineId(item.id) : undefined
                        }
                        onCancelLearnAlias={() => setLearningLineId(null)}
                        onCommitLearnAlias={
                          onLearnChargeAlias
                            ? (cid) => onLearnChargeAlias(cid, item.rawName)
                            : undefined
                        }
                      />
                    )
                  })
                )}
              </tbody>
              <tfoot className="border-t border-zinc-200 bg-zinc-50/80 text-xs">
                <tr>
                  <td colSpan={7} className="px-3 py-2.5 text-zinc-500">
                    <span className="font-medium text-zinc-700">
                      {locale === 'zh'
                        ? `合计 ${billItems.length} 项费用明细`
                        : `Total ${billItems.length} line item(s)`}
                    </span>
                    {visibleBillItems.length !== billItems.length && (
                      <span className="ml-2 text-zinc-400">
                        ({locale === 'zh'
                          ? `当前显示 ${visibleBillItems.length} 项`
                          : `showing ${visibleBillItems.length}`})
                      </span>
                    )}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-2.5 text-right text-[13px] font-semibold text-zinc-950">
                    {formatMoney(report.totalBilledMinor, report.settlementCurrency)}
                  </td>
                  <td colSpan={2} className="num-tabular whitespace-nowrap px-1.5 py-2.5 text-left">
                    {report.totalHardDisputedMinor > 0 ? (
                      <span className="font-semibold text-red-700">
                        −{formatMoney(report.totalHardDisputedMinor, report.settlementCurrency)}
                      </span>
                    ) : (
                      <span className="font-medium text-emerald-700">
                        {locale === 'zh' ? '全部通过' : 'All Clean'}
                      </span>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}

      {/* Quote Baseline Table */}
      {activeTab === 'quote' && (
        <QuoteBaselineTable
          locale={locale}
          shipment={shipment}
          billItems={billItems}
          quoteItems={quoteItems}
          contractRateCards={contractRateCards}
          normalizer={normalizer}
          onChangeQuoteItems={onChangeQuoteItems}
          onAddQuoteRow={handleAddQuoteRow}
          onSaveAsRateCard={onSaveAsRateCard}
        />
      )}
    </section>
  )
}
