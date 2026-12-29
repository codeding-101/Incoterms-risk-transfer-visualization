import { Fragment, useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Filter,
  GitCompareArrows,
  Info,
  Plus,
  ScrollText,
  ShieldAlert,
  ShieldBan,
  Tag,
  Trash2,
  Wand2,
} from 'lucide-react'
import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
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
import { RevisionDiffPanel, type RevisionBaselineSnapshot } from './RevisionDiffPanel'
import { UI_TEXT, UNIT_LABELS, type Locale } from '../i18n'

const CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']
const UNITS: BillingUnit[] = [
  'per_bl',
  'per_container',
  'per_cbm',
  'per_kg',
  'per_day',
  'per_shipment',
  'percentage',
  'flexible',
]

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
  const [savedCardNotice, setSavedCardNotice] = useState(false)
  const [blockedLineId, setBlockedLineId] = useState<string | null>(null)
  const [learningLineId, setLearningLineId] = useState<string | null>(null)
  const [onlyFlagged, setOnlyFlagged] = useState(false)

  const summaryByLineId = useMemo(
    () => new Map(report.lineSummaries.map((s) => [s.lineItemId, s])),
    [report.lineSummaries],
  )

  const flaggedBillCount = useMemo(
    () => billItems.filter((item) => getWorstSeverity(summaryByLineId.get(item.id)) !== 'clean').length,
    [billItems, summaryByLineId],
  )

  const visibleBillItems = useMemo(() => {
    if (!onlyFlagged) return billItems
    return billItems.filter((item) => getWorstSeverity(summaryByLineId.get(item.id)) !== 'clean')
  }, [billItems, onlyFlagged, summaryByLineId])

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

        // Safe clamping against NaN / Infinity / catastrophic magnitudes so BigInt math never throws
        if ('unitPrice' in patch) {
          next.unitPrice = clampSafeNumber(patch.unitPrice ?? 0, {
            min: -EXTREME_LIMITS.MAX_SAFE_AMOUNT,
            max: EXTREME_LIMITS.MAX_SAFE_AMOUNT,
          })
        }
        if ('quantity' in patch) {
          next.quantity = clampSafeNumber(patch.quantity ?? 0, {
            min: -EXTREME_LIMITS.MAX_SAFE_QUANTITY,
            max: EXTREME_LIMITS.MAX_SAFE_QUANTITY * 10,
          })
        }
        if ('billedAmount' in patch) {
          next.billedAmount = clampSafeNumber(patch.billedAmount ?? 0, {
            min: -EXTREME_LIMITS.MAX_SAFE_AMOUNT * 10,
            max: EXTREME_LIMITS.MAX_SAFE_AMOUNT * 10,
          })
        }
        if ('billedFxRate' in patch && patch.billedFxRate !== undefined) {
          next.billedFxRate = clampSafeNumber(patch.billedFxRate, {
            min: 0,
            max: EXTREME_LIMITS.MAX_FX_RATE,
          })
        }

        // Clear stale FX when switched back to settlement currency
        if (next.currency === shipment.settlementCurrency) {
          next.billedFxRate = undefined
        }

        // Recalculate original billed amount when price/qty/currency changes (skip percentage rates where unitPrice is %)
        if (autoRecalcOrig && next.unit !== 'percentage') {
          next.billedAmount = fromMinor(
            multiplyMinorByQuantity(toMinor(next.unitPrice || 0, next.currency), next.quantity || 0),
            next.currency,
          )
        }

        // Critical reactivity fix: whenever ANY financial/unit/FX field is edited, clear any stale
        // imported `billedSettlementAmount` so auditPipeline immediately recomputes live totals & findings.
        const affectsSettlement =
          'unitPrice' in patch ||
          'quantity' in patch ||
          'currency' in patch ||
          'billedAmount' in patch ||
          'billedFxRate' in patch ||
          'unit' in patch
        if (affectsSettlement && !('billedSettlementAmount' in patch)) {
          next.billedSettlementAmount = undefined
        }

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

  const handleUpdateQuote = (id: string, patch: Partial<QuoteBaselineItem>) => {
    onChangeQuoteItems(
      quoteItems.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )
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

  const handleDeleteQuoteRow = (id: string) => {
    onChangeQuoteItems(quoteItems.filter((item) => item.id !== id))
  }

  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white">
      <datalist id="freightlint-charge-glossary">
        {glossaryOptions.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>

      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-md bg-zinc-100 p-0.5">
            <button
              type="button"
              onClick={() => onTabChange('bill')}
              className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition ${
                activeTab === 'bill'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              {t.billTab} ({billItems.length})
            </button>
            <button
              type="button"
              onClick={() => onTabChange('quote')}
              className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition ${
                activeTab === 'quote'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              {t.quoteTab} ({quoteItems.length})
            </button>
            <button
              type="button"
              onClick={() => onTabChange('diff')}
              className={`inline-flex cursor-pointer items-center gap-1 rounded px-3 py-1 text-xs font-medium transition ${
                activeTab === 'diff'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              <GitCompareArrows className="h-3 w-3 text-zinc-400" />
              {locale === 'zh' ? '版本复核 (v1→v2)' : 'Rev Diff (v1→v2)'}
              {revisionBaseline && (
                <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
              )}
            </button>
          </div>

          {activeTab === 'bill' && flaggedBillCount > 0 && (
            <button
              type="button"
              onClick={() => setOnlyFlagged((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                onlyFlagged
                  ? 'border-red-700 bg-red-700 text-white'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <Filter className={`h-3 w-3 ${onlyFlagged ? 'text-white' : 'text-zinc-400'}`} />
              <span>{locale === 'zh' ? '仅看异常行' : 'Flagged'}</span>
              <span
                className={`num-tabular font-semibold ${onlyFlagged ? 'text-white' : 'text-red-700'}`}
              >
                {flaggedBillCount}
              </span>
            </button>
          )}

          {activeTab === 'bill' && guardrailAlertCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50/80 px-2 py-1 text-[11px] font-medium text-amber-800">
              <ShieldAlert className="h-3 w-3 text-amber-600" />
              {locale === 'zh'
                ? `录入边界提示 ${guardrailAlertCount} 项`
                : `${guardrailAlertCount} input check${guardrailAlertCount > 1 ? 's' : ''}`}
            </span>
          )}
        </div>

        {activeTab !== 'diff' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenFileModal(activeTab)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 hover:text-zinc-950"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
              {t.importFileBtn}
            </button>
            <button
              type="button"
              onClick={() => onOpenPasteModal(activeTab)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 hover:text-zinc-950"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-zinc-500" />
              {t.pasteTextBtn}
            </button>
            <button
              type="button"
              onClick={activeTab === 'bill' ? handleAddBillRow : handleAddQuoteRow}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" />
              {t.addRowBtn}
            </button>
          </div>
        )}
      </div>

      {/* Contract Rate Card Quick Bar (visible on Pre-Booking Quote tab) */}
      {activeTab === 'quote' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50/80 px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700">
              <ScrollText className="h-3.5 w-3.5 text-zinc-500" />
              {locale === 'zh' ? '套用长期协议价目表：' : 'Apply Contract Rate Card:'}
            </span>
            <select
              defaultValue=""
              onChange={(e) => {
                const picked = contractRateCards.find((c) => c.id === e.target.value)
                if (picked) {
                  onChangeQuoteItems(picked.items.map((item) => ({ ...item })))
                }
                e.target.value = ''
              }}
              className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none"
            >
              <option value="">
                {locale === 'zh'
                  ? `选择已存协议 (${contractRateCards.length} 套)...`
                  : `Choose saved card (${contractRateCards.length})...`}
              </option>
              {contractRateCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.transportMode} · {c.items.length}项)
                </option>
              ))}
            </select>
          </div>

          {onSaveAsRateCard && quoteItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const label = `${shipment.forwarderName || 'Forwarder'} · ${shipment.originPortCode || 'ANY'} ${shipment.transportMode === 'FCL' ? (shipment.containerSize ?? '40HQ') : shipment.transportMode}`
                onSaveAsRateCard(label, quoteItems)
                setSavedCardNotice(true)
                setTimeout(() => setSavedCardNotice(false), 1800)
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 transition hover:bg-zinc-100"
            >
              {savedCardNotice ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  {locale === 'zh' ? '已存协议库' : 'Saved to Library'}
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5 text-zinc-500" />
                  {locale === 'zh' ? '存为长期协议价目表' : 'Save as Rate Card'}
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Invoice Revision Diff Tab (v1 -> v2) */}
      {activeTab === 'diff' && (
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
      )}

      {/* Bill Table */}
      {activeTab === 'bill' && (
        <div className="overflow-x-auto">
          {billItems.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-zinc-500">{t.billEmptyHint}</div>
          ) : (
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="min-w-[165px] whitespace-nowrap px-2.5 py-2.5 font-medium">{t.colChargeName}</th>
                  <th className="w-[64px] whitespace-nowrap px-1 py-2.5 font-medium">{t.colCurrency}</th>
                  <th className="w-[74px] whitespace-nowrap px-1 py-2.5 text-right font-medium">{t.colUnitPrice}</th>
                  <th className="w-[50px] whitespace-nowrap px-1 py-2.5 text-right font-medium">{t.colQty}</th>
                  <th className="w-[92px] whitespace-nowrap px-1 py-2.5 font-medium">{t.colUnit}</th>
                  <th className="w-[76px] whitespace-nowrap px-1 py-2.5 text-right font-medium">{t.colBilledOrig}</th>
                  <th className="w-[60px] whitespace-nowrap px-1 py-2.5 text-right font-medium">{t.colFx}</th>
                  <th className="w-[96px] whitespace-nowrap px-1.5 py-2.5 text-right font-medium">{t.colSettlement}</th>
                  <th className="w-[104px] whitespace-nowrap px-1.5 py-2.5 font-medium">{t.colStatus}</th>
                  <th className="w-12 px-1 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visibleBillItems.map((item) => {
                  const summary = summaryByLineId.get(item.id)
                  const severity = getWorstSeverity(summary)
                  const isSelected = selectedLineId === item.id
                  const rowGuardrails = lineGuardrailsById.get(item.id) ?? []
                  const fieldTone = (field: InputGuardrailIssue['field']) => {
                    const hit = rowGuardrails.find((g) => g.field === field)
                    if (!hit) return 'border-zinc-200 bg-white'
                    if (hit.severity === 'error') return 'border-red-400 bg-red-50/50'
                    if (hit.severity === 'warning') return 'border-amber-400 bg-amber-50/40'
                    return 'border-zinc-200 bg-white'
                  }

                  const borderClass =
                    severity === 'error'
                      ? 'border-l-2 border-l-red-600'
                      : severity === 'warning'
                        ? 'border-l-2 border-l-amber-500'
                        : severity === 'advisory'
                          ? 'border-l-2 border-l-zinc-400'
                          : 'border-l-2 border-l-transparent'

                  return (
                    <Fragment key={item.id}>
                      <tr
                        id={`bill-row-${item.id}`}
                        onClick={() => onSelectLine(item.id)}
                        className={`cursor-pointer transition ${borderClass} ${
                          isSelected ? 'bg-zinc-100/80' : 'bg-white hover:bg-zinc-50/70'
                        }`}
                      >
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          list="freightlint-charge-glossary"
                          value={item.rawName}
                          placeholder={
                            locale === 'zh'
                              ? '输入费用名 (支持联想如 THC / DOC / EU ETS)'
                              : 'Charge name (type to autocomplete)'
                          }
                          onChange={(e) => handleUpdateBill(item.id, { rawName: e.target.value })}
                          className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-zinc-900 hover:border-zinc-200 focus:border-zinc-900 focus:bg-white focus:outline-none"
                        />
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 px-1">
                          {summary?.canonicalId ? (
                            <span className="inline-block whitespace-nowrap rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                              {locale === 'zh' ? summary.canonicalNameZh : summary.canonicalNameEn}
                            </span>
                          ) : learningLineId === item.id && onLearnChargeAlias ? (
                            <select
                              autoFocus
                              defaultValue=""
                              onClick={(e) => e.stopPropagation()}
                              onBlur={() => setLearningLineId(null)}
                              onChange={(e) => {
                                const cid = e.target.value
                                if (cid) {
                                  onLearnChargeAlias(cid, item.rawName)
                                }
                                setLearningLineId(null)
                              }}
                              className="max-w-[200px] rounded border border-zinc-900 bg-white px-1 py-0.5 text-[10px] font-medium text-zinc-900 focus:outline-none"
                            >
                              <option value="">
                                {locale === 'zh' ? '选择归类标准科目...' : 'Map to canonical charge...'}
                              </option>
                              {taxonomy.charges.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {locale === 'zh' ? `${c.nameZh} (${c.id})` : `${c.nameEn} (${c.id})`}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <>
                              <span className="text-[10px] text-zinc-400">{t.unrecognized}</span>
                              {onLearnChargeAlias && item.rawName.trim().length >= 2 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setLearningLineId(item.id)
                                  }}
                                  title={
                                    locale === 'zh'
                                      ? '将此货代自定义费名永久归类到标准科目，即时解锁 R2/R3/R4/R6 与 ERP 科目映射'
                                      : 'Learn this custom charge name into a canonical taxonomy entry'
                                  }
                                  className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.2 text-[10px] font-medium text-zinc-600 transition hover:border-zinc-900 hover:bg-zinc-900 hover:text-white"
                                >
                                  <Tag className="h-2.5 w-2.5" />
                                  {locale === 'zh' ? '归类学习' : 'Map Alias'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-1 py-2">
                        <select
                          value={item.currency}
                          onChange={(e) =>
                            handleUpdateBill(
                              item.id,
                              { currency: e.target.value as CurrencyCode },
                              true,
                            )
                          }
                          className="rounded border border-zinc-200 bg-white px-1 py-1 text-xs font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none"
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-1 py-2">
                        <input
                          type="number"
                          step="any"
                          value={item.unitPrice}
                          onChange={(e) =>
                            handleUpdateBill(
                              item.id,
                              { unitPrice: Number(e.target.value) || 0 },
                              true,
                            )
                          }
                          className={`num-tabular w-full min-w-[68px] rounded border px-1.5 py-1 text-right text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('unitPrice')}`}
                        />
                      </td>

                      <td className="px-1 py-2">
                        <input
                          type="number"
                          step="any"
                          min={0}
                          value={item.quantity}
                          onChange={(e) =>
                            handleUpdateBill(
                              item.id,
                              { quantity: Number(e.target.value) || 0 },
                              true,
                            )
                          }
                          className={`num-tabular w-full min-w-[44px] rounded border px-1.5 py-1 text-right text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('quantity')}`}
                        />
                      </td>

                      <td className="px-1 py-2">
                        <select
                          value={item.unit}
                          onChange={(e) =>
                            handleUpdateBill(item.id, { unit: e.target.value as BillingUnit })
                          }
                          className={`w-full rounded border px-1 py-1 text-[11px] text-zinc-700 focus:border-zinc-900 focus:outline-none ${fieldTone('unit')}`}
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {UNIT_LABELS[locale][u]}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-1 py-2">
                        <input
                          type="number"
                          step="any"
                          value={item.billedAmount}
                          onChange={(e) =>
                            handleUpdateBill(item.id, { billedAmount: Number(e.target.value) || 0 })
                          }
                          className={`num-tabular w-full min-w-[68px] rounded border px-1.5 py-1 text-right font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('billedAmount')}`}
                        />
                      </td>

                      <td className="px-1 py-2">
                        {item.currency === shipment.settlementCurrency ? (
                          <span className="block text-right text-zinc-400">1.00</span>
                        ) : (
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={item.billedFxRate ?? ''}
                            placeholder={String(shipment.benchmarkFxRates[item.currency] ?? 1)}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              handleUpdateBill(item.id, {
                                billedFxRate:
                                  e.target.value === '' || !Number.isFinite(v) ? undefined : v,
                              })
                            }}
                            className={`num-tabular w-full min-w-[52px] rounded border px-1.5 py-1 text-right text-zinc-800 focus:border-zinc-900 focus:outline-none ${fieldTone('fx')}`}
                          />
                        )}
                      </td>

                      <td className="num-tabular whitespace-nowrap px-1.5 py-2 text-right font-semibold text-zinc-900">
                        {summary
                          ? formatMoney(summary.billedSettlementMinor, report.settlementCurrency)
                          : '—'}
                      </td>

                      <td className="px-1.5 py-2">
                        {severity === 'clean' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
                            <CheckCircle2 className="h-3 w-3 text-emerald-600/80" />
                            {t.cleanRow}
                          </span>
                        )}
                        {severity === 'error' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-red-200 bg-red-50/80 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                              <AlertOctagon className="h-3 w-3" />
                              {summary.findings.length}{' '}
                              {locale === 'zh'
                                ? '项异常'
                                : summary.findings.length === 1
                                  ? 'issue'
                                  : 'issues'}
                            </span>
                            {summary.hardDisputedMinor > 0 && (
                              <div className="num-tabular mt-0.5 whitespace-nowrap text-[11px] font-semibold text-red-700">
                                −{formatMoney(summary.hardDisputedMinor, report.settlementCurrency)}
                              </div>
                            )}
                          </div>
                        )}
                        {severity === 'warning' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50/80 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                              {summary.findings.length}{' '}
                              {locale === 'zh' ? '项预警' : 'warn'}
                            </span>
                            {summary.hardDisputedMinor > 0 && (
                              <div className="num-tabular mt-0.5 text-[11px] font-semibold text-amber-800">
                                −{formatMoney(summary.hardDisputedMinor, report.settlementCurrency)}
                              </div>
                            )}
                          </div>
                        )}
                        {severity === 'advisory' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                              <Info className="h-3 w-3" />
                              {locale === 'zh' ? '参考' : 'Advice'}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="px-1 py-2 text-center">
                        <div className="inline-flex items-center gap-0.5">
                          {onQuickBlockLine && item.rawName.trim().length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onQuickBlockLine(item, summary?.canonicalId ?? null)
                                setBlockedLineId(item.id)
                                setTimeout(
                                  () => setBlockedLineId((prev) => (prev === item.id ? null : prev)),
                                  1800,
                                )
                              }}
                              title={
                                locale === 'zh'
                                  ? '将此费用一键加入企业 R14 禁收红线'
                                  : 'Block this charge as a permanent R14 company policy'
                              }
                              className={`cursor-pointer rounded p-1 transition ${
                                blockedLineId === item.id
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'text-zinc-400 hover:bg-zinc-100 hover:text-red-700'
                              }`}
                              aria-label="Block as R14 policy"
                            >
                              {blockedLineId === item.id ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <ShieldBan className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteBillRow(item.id)
                            }}
                            className="cursor-pointer rounded p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-red-700"
                            aria-label="Delete row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                      </tr>

                      {rowGuardrails.length > 0 && (
                        <tr className="bg-zinc-50/70">
                          <td colSpan={10} className="px-3 py-1.5">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                              {rowGuardrails.map((g, gIdx) => (
                                <div
                                  key={`${item.id}-guard-${g.code}-${gIdx}`}
                                  className={`inline-flex flex-wrap items-center gap-1.5 ${
                                    g.severity === 'error'
                                      ? 'font-medium text-red-700'
                                      : g.severity === 'warning'
                                        ? 'font-medium text-amber-800'
                                        : 'text-zinc-600'
                                  }`}
                                >
                                  {g.severity === 'error' ? (
                                    <AlertOctagon className="h-3 w-3 shrink-0" />
                                  ) : g.severity === 'warning' ? (
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                  ) : (
                                    <Info className="h-3 w-3 shrink-0 text-zinc-400" />
                                  )}
                                  <span>{locale === 'zh' ? g.messageZh : g.messageEn}</span>
                                  {g.quickFixPatch && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        const needsOrigRecalc =
                                          'quantity' in g.quickFixPatch! ||
                                          'unitPrice' in g.quickFixPatch!
                                        handleUpdateBill(
                                          item.id,
                                          g.quickFixPatch!,
                                          needsOrigRecalc,
                                        )
                                      }}
                                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-zinc-800 transition hover:border-zinc-900 hover:bg-zinc-900 hover:text-white"
                                    >
                                      <Wand2 className="h-2.5 w-2.5" />
                                      {locale === 'zh' ? g.quickFixLabelZh : g.quickFixLabelEn}
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Quote Baseline Table */}
      {activeTab === 'quote' && (
        <div className="overflow-x-auto">
          {quoteItems.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-zinc-500">{t.quoteEmptyHint}</div>
          ) : (
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{t.colChargeName}</th>
                  <th className="w-20 px-2 py-2.5 font-medium">{t.colCurrency}</th>
                  <th className="w-28 px-2 py-2.5 text-right font-medium">{t.colUnitPrice}</th>
                  <th className="w-20 px-2 py-2.5 text-right font-medium">{t.colQty}</th>
                  <th className="w-32 px-2 py-2.5 font-medium">{t.colUnit}</th>
                  <th className="w-10 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {quoteItems.map((q) => {
                  const norm = normalizer.normalize(q.rawName)
                  return (
                    <tr key={q.id} className="bg-white hover:bg-zinc-50/70">
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          list="freightlint-charge-glossary"
                          value={q.rawName}
                          placeholder={
                            locale === 'zh' ? '报价科目 (支持联想如 O/F All-In / THC)' : 'Quoted charge'
                          }
                          onChange={(e) => handleUpdateQuote(q.id, { rawName: e.target.value })}
                          className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-zinc-900 hover:border-zinc-200 focus:border-zinc-900 focus:bg-white focus:outline-none"
                        />
                        <div className="mt-0.5 px-1">
                          {norm.entry ? (
                            <span className="inline-block rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                              {locale === 'zh' ? norm.entry.nameZh : norm.entry.nameEn}
                            </span>
                          ) : (
                            <span className="text-[10px] text-zinc-400">{t.unrecognized}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={q.currency}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { currency: e.target.value as CurrencyCode })
                          }
                          className="rounded border border-zinc-200 bg-white px-1.5 py-1 text-xs font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none"
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="any"
                          value={q.unitPrice}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { unitPrice: Number(e.target.value) || 0 })
                          }
                          className="num-tabular w-full rounded border border-zinc-200 bg-white px-2 py-1 text-right text-zinc-900 focus:border-zinc-900 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          step="any"
                          value={q.quantity ?? 1}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { quantity: Number(e.target.value) || 1 })
                          }
                          className="num-tabular w-full rounded border border-zinc-200 bg-white px-2 py-1 text-right text-zinc-900 focus:border-zinc-900 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={q.unit}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { unit: e.target.value as BillingUnit })
                          }
                          className="w-full rounded border border-zinc-200 bg-white px-1.5 py-1 text-[11px] text-zinc-700 focus:border-zinc-900 focus:outline-none"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {UNIT_LABELS[locale][u]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteQuoteRow(q.id)}
                          className="cursor-pointer rounded p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-red-700"
                          aria-label="Delete quote row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  )
}
