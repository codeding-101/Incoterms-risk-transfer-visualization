import { useMemo, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Info,
  Plus,
  ScrollText,
  ShieldBan,
  Trash2,
} from 'lucide-react'
import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import type {
  AuditReport,
  BillLineItem,
  LineAuditSummary,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { formatMoney, fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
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
  activeTab: 'bill' | 'quote'
  onTabChange: (tab: 'bill' | 'quote') => void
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
}: BillEditorTableProps) {
  const t = UI_TEXT[locale]
  const taxonomy = rulesPack?.taxonomy ?? DEFAULT_RULES_PACK.taxonomy
  const normalizer = useMemo(() => new ChargeNormalizer(taxonomy), [taxonomy])
  const [savedCardNotice, setSavedCardNotice] = useState(false)
  const [blockedLineId, setBlockedLineId] = useState<string | null>(null)

  const summaryByLineId = useMemo(
    () => new Map(report.lineSummaries.map((s) => [s.lineItemId, s])),
    [report.lineSummaries],
  )

  const handleUpdateBill = (id: string, patch: Partial<BillLineItem>, autoRecalcOrig = false) => {
    onChangeBillItems(
      billItems.map((item) => {
        if (item.id !== id) return item
        const next = { ...item, ...patch }
        if (autoRecalcOrig) {
          next.billedAmount = fromMinor(
            multiplyMinorByQuantity(toMinor(next.unitPrice || 0, next.currency), next.quantity || 0),
            next.currency,
          )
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
    <section className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onTabChange('bill')}
            className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'bill'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.billTab} ({billItems.length})
          </button>
          <button
            type="button"
            onClick={() => onTabChange('quote')}
            className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === 'quote'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.quoteTab} ({quoteItems.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenFileModal(activeTab)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-teal-600" />
            {t.importFileBtn}
          </button>
          <button
            type="button"
            onClick={() => onOpenPasteModal(activeTab)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            {t.pasteTextBtn}
          </button>
          <button
            type="button"
            onClick={activeTab === 'bill' ? handleAddBillRow : handleAddQuoteRow}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            {t.addRowBtn}
          </button>
        </div>
      </div>

      {/* Contract Rate Card Quick Bar (visible on Pre-Booking Quote tab) */}
      {activeTab === 'quote' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50/50 px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-indigo-900">
              <ScrollText className="h-3.5 w-3.5 text-indigo-600" />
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
              className="rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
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
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              {savedCardNotice ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  {locale === 'zh' ? '已存协议库' : 'Saved to Library'}
                </>
              ) : (
                <>
                  <BookmarkPlus className="h-3.5 w-3.5 text-indigo-600" />
                  {locale === 'zh' ? '存为长期协议价目表' : 'Save as Rate Card'}
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Bill Table */}
      {activeTab === 'bill' && (
        <div className="overflow-x-auto">
          {billItems.length === 0 ? (
            <div className="px-6 py-14 text-center text-xs text-slate-500">{t.billEmptyHint}</div>
          ) : (
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-50">
                <tr className="text-slate-500">
                  <th className="min-w-[165px] whitespace-nowrap px-2.5 py-2.5 font-semibold">{t.colChargeName}</th>
                  <th className="w-[64px] whitespace-nowrap px-1 py-2.5 font-semibold">{t.colCurrency}</th>
                  <th className="w-[74px] whitespace-nowrap px-1 py-2.5 text-right font-semibold">{t.colUnitPrice}</th>
                  <th className="w-[50px] whitespace-nowrap px-1 py-2.5 text-right font-semibold">{t.colQty}</th>
                  <th className="w-[92px] whitespace-nowrap px-1 py-2.5 font-semibold">{t.colUnit}</th>
                  <th className="w-[76px] whitespace-nowrap px-1 py-2.5 text-right font-semibold">{t.colBilledOrig}</th>
                  <th className="w-[60px] whitespace-nowrap px-1 py-2.5 text-right font-semibold">{t.colFx}</th>
                  <th className="w-[96px] whitespace-nowrap px-1.5 py-2.5 text-right font-semibold">{t.colSettlement}</th>
                  <th className="w-[104px] whitespace-nowrap px-1.5 py-2.5 font-semibold">{t.colStatus}</th>
                  <th className="w-12 px-1 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {billItems.map((item) => {
                  const summary = summaryByLineId.get(item.id)
                  const severity = getWorstSeverity(summary)
                  const isSelected = selectedLineId === item.id

                  const borderClass =
                    severity === 'error'
                      ? 'border-l-4 border-l-rose-500'
                      : severity === 'warning'
                        ? 'border-l-4 border-l-amber-500'
                        : severity === 'advisory'
                          ? 'border-l-4 border-l-sky-500'
                          : 'border-l-4 border-l-emerald-400'

                  return (
                    <tr
                      key={item.id}
                      id={`bill-row-${item.id}`}
                      onClick={() => onSelectLine(item.id)}
                      className={`cursor-pointer transition ${borderClass} ${
                        isSelected ? 'bg-teal-50/60' : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={item.rawName}
                          placeholder={locale === 'zh' ? '输入费用名 (如 THC / DOC)' : 'Charge name'}
                          onChange={(e) => handleUpdateBill(item.id, { rawName: e.target.value })}
                          className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-slate-900 hover:border-slate-200 focus:border-teal-500 focus:bg-white focus:outline-none"
                        />
                        <div className="mt-1 px-1">
                          {summary?.canonicalId ? (
                            <span className="inline-block whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              {locale === 'zh' ? summary.canonicalNameZh : summary.canonicalNameEn}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">{t.unrecognized}</span>
                          )}
                        </div>
                      </td>

                      <td className="px-1.5 py-2.5">
                        <select
                          value={item.currency}
                          onChange={(e) =>
                            handleUpdateBill(
                              item.id,
                              { currency: e.target.value as CurrencyCode },
                              true,
                            )
                          }
                          className="rounded border border-slate-200 bg-white px-1 py-1 text-xs font-semibold text-slate-800 focus:border-teal-500 focus:outline-none"
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-1 py-2.5">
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
                          className="num-tabular w-full min-w-[68px] rounded border border-slate-200 bg-white px-1.5 py-1 text-right text-slate-900 focus:border-teal-500 focus:outline-none"
                        />
                      </td>

                      <td className="px-1 py-2.5">
                        <input
                          type="number"
                          step="any"
                          value={item.quantity}
                          onChange={(e) =>
                            handleUpdateBill(
                              item.id,
                              { quantity: Number(e.target.value) || 0 },
                              true,
                            )
                          }
                          className="num-tabular w-full min-w-[44px] rounded border border-slate-200 bg-white px-1.5 py-1 text-right text-slate-900 focus:border-teal-500 focus:outline-none"
                        />
                      </td>

                      <td className="px-1 py-2.5">
                        <select
                          value={item.unit}
                          onChange={(e) =>
                            handleUpdateBill(item.id, { unit: e.target.value as BillingUnit })
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1 py-1 text-[11px] text-slate-700 focus:border-teal-500 focus:outline-none"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {UNIT_LABELS[locale][u]}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-1 py-2.5">
                        <input
                          type="number"
                          step="any"
                          value={item.billedAmount}
                          onChange={(e) =>
                            handleUpdateBill(item.id, { billedAmount: Number(e.target.value) || 0 })
                          }
                          className="num-tabular w-full min-w-[68px] rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-semibold text-slate-900 focus:border-teal-500 focus:outline-none"
                        />
                      </td>

                      <td className="px-1 py-2.5">
                        {item.currency === shipment.settlementCurrency ? (
                          <span className="block text-right text-slate-400">1.00</span>
                        ) : (
                          <input
                            type="number"
                            step="0.01"
                            value={item.billedFxRate ?? ''}
                            placeholder={String(shipment.benchmarkFxRates[item.currency] ?? 1)}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              handleUpdateBill(item.id, {
                                billedFxRate: e.target.value === '' || !Number.isFinite(v) ? undefined : v,
                              })
                            }}
                            className="num-tabular w-full min-w-[52px] rounded border border-slate-200 bg-white px-1.5 py-1 text-right text-slate-800 focus:border-teal-500 focus:outline-none"
                          />
                        )}
                      </td>

                      <td className="num-tabular whitespace-nowrap px-2 py-2.5 text-right font-semibold text-slate-900">
                        {summary
                          ? formatMoney(summary.billedSettlementMinor, report.settlementCurrency)
                          : '—'}
                      </td>

                      <td className="px-2 py-2.5">
                        {severity === 'clean' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            {t.cleanRow}
                          </span>
                        )}
                        {severity === 'error' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800">
                              <AlertOctagon className="h-3 w-3" />
                              {summary.findings.length}{' '}
                              {locale === 'zh'
                                ? '项异常'
                                : summary.findings.length === 1
                                  ? 'issue'
                                  : 'issues'}
                            </span>
                            {summary.hardDisputedMinor > 0 && (
                              <div className="num-tabular mt-0.5 whitespace-nowrap text-[11px] font-bold text-rose-700">
                                −{formatMoney(summary.hardDisputedMinor, report.settlementCurrency)}
                              </div>
                            )}
                          </div>
                        )}
                        {severity === 'warning' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                              {summary.findings.length}{' '}
                              {locale === 'zh' ? '项预警' : 'warn'}
                            </span>
                            {summary.hardDisputedMinor > 0 && (
                              <div className="num-tabular mt-0.5 text-[11px] font-bold text-amber-700">
                                −{formatMoney(summary.hardDisputedMinor, report.settlementCurrency)}
                              </div>
                            )}
                          </div>
                        )}
                        {severity === 'advisory' && summary && (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                              <Info className="h-3 w-3" />
                              {locale === 'zh' ? '参考' : 'Advice'}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="px-1.5 py-2.5 text-center">
                        <div className="inline-flex items-center gap-0.5">
                          {onQuickBlockLine && item.rawName.trim().length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onQuickBlockLine(item, summary?.canonicalId ?? null)
                                setBlockedLineId(item.id)
                                setTimeout(() => setBlockedLineId((prev) => (prev === item.id ? null : prev)), 1800)
                              }}
                              title={
                                locale === 'zh'
                                  ? '将此费用一键加入企业 R14 禁收红线'
                                  : 'Block this charge as a permanent R14 company policy'
                              }
                              className={`cursor-pointer rounded p-1 transition ${
                                blockedLineId === item.id
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'text-slate-400 hover:bg-rose-50 hover:text-rose-700'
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
                            className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="Delete row"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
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
            <div className="px-6 py-14 text-center text-xs text-slate-500">{t.quoteEmptyHint}</div>
          ) : (
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">{t.colChargeName}</th>
                  <th className="w-20 px-2 py-2.5 font-semibold">{t.colCurrency}</th>
                  <th className="w-28 px-2 py-2.5 text-right font-semibold">{t.colUnitPrice}</th>
                  <th className="w-20 px-2 py-2.5 text-right font-semibold">{t.colQty}</th>
                  <th className="w-32 px-2 py-2.5 font-semibold">{t.colUnit}</th>
                  <th className="w-10 px-2 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quoteItems.map((q) => {
                  const norm = normalizer.normalize(q.rawName)
                  return (
                    <tr key={q.id} className="bg-white hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={q.rawName}
                          placeholder={locale === 'zh' ? '报价科目 (如 O/F All-In)' : 'Quoted charge'}
                          onChange={(e) => handleUpdateQuote(q.id, { rawName: e.target.value })}
                          className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-slate-900 hover:border-slate-200 focus:border-teal-500 focus:bg-white focus:outline-none"
                        />
                        <div className="mt-1 px-1">
                          {norm.entry ? (
                            <span className="inline-block rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                              {locale === 'zh' ? norm.entry.nameZh : norm.entry.nameEn}
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">{t.unrecognized}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2.5">
                        <select
                          value={q.currency}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { currency: e.target.value as CurrencyCode })
                          }
                          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-800"
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="number"
                          step="any"
                          value={q.unitPrice}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { unitPrice: Number(e.target.value) || 0 })
                          }
                          className="num-tabular w-full rounded border border-slate-200 bg-white px-2 py-1 text-right text-slate-900"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <input
                          type="number"
                          step="any"
                          value={q.quantity ?? 1}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { quantity: Number(e.target.value) || 1 })
                          }
                          className="num-tabular w-full rounded border border-slate-200 bg-white px-2 py-1 text-right text-slate-900"
                        />
                      </td>
                      <td className="px-2 py-2.5">
                        <select
                          value={q.unit}
                          onChange={(e) =>
                            handleUpdateQuote(q.id, { unit: e.target.value as BillingUnit })
                          }
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {UNIT_LABELS[locale][u]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteQuoteRow(q.id)}
                          className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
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
