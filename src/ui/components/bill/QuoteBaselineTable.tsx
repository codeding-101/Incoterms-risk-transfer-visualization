import { useState } from 'react'
import { BookmarkPlus, Check, CopyPlus, Plus, ScrollText, Trash2 } from 'lucide-react'
import type { BillingUnit, CurrencyCode } from '@/rules'
import type { BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import type { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { UI_TEXT, UNIT_LABELS, type Locale } from '../../i18n'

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

interface QuoteBaselineTableProps {
  locale: Locale
  shipment: ShipmentContext
  billItems?: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
  contractRateCards: ContractRateCard[]
  normalizer: ChargeNormalizer
  onChangeQuoteItems: (items: QuoteBaselineItem[]) => void
  onAddQuoteRow?: () => void
  onSaveAsRateCard?: (name: string, items: QuoteBaselineItem[]) => void
}

export function QuoteBaselineTable({
  locale,
  shipment,
  billItems = [],
  quoteItems,
  contractRateCards,
  normalizer,
  onChangeQuoteItems,
  onAddQuoteRow,
  onSaveAsRateCard,
}: QuoteBaselineTableProps) {
  const t = UI_TEXT[locale]
  const [savedCardNotice, setSavedCardNotice] = useState(false)

  const handleUpdateQuote = (id: string, patch: Partial<QuoteBaselineItem>) => {
    onChangeQuoteItems(
      quoteItems.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )
  }

  const handleDeleteQuoteRow = (id: string) => {
    onChangeQuoteItems(quoteItems.filter((item) => item.id !== id))
  }

  return (
    <>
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

      <div className="overflow-x-auto">
        {quoteItems.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-xs text-zinc-500">
            <p className="max-w-md leading-relaxed">{t.quoteEmptyHint}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {billItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now()
                    onChangeQuoteItems(
                      billItems.map((b, i) => ({
                        id: `quote-${now}-${i + 1}`,
                        rawName: b.rawName,
                        currency: b.currency,
                        unitPrice: b.unitPrice,
                        quantity: b.quantity,
                        unit: b.unit,
                      })),
                    )
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition hover:border-zinc-900 hover:bg-zinc-50"
                >
                  <CopyPlus className="h-3.5 w-3.5 text-zinc-500" />
                  {locale === 'zh'
                    ? `从当前账单复制 (${billItems.length} 项) 作为报价初稿`
                    : `Clone Current Bill (${billItems.length}) as Draft Quote`}
                </button>
              )}
              {onAddQuoteRow && (
                <button
                  type="button"
                  onClick={onAddQuoteRow}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {locale === 'zh' ? '手动新增报价行' : 'Add Quote Row'}
                </button>
              )}
            </div>
          </div>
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
              {quoteItems.map((q, idx) => {
                const norm = normalizer.normalize(q.rawName)
                const isLast = idx === quoteItems.length - 1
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
                        onFocus={(e) => e.currentTarget.select()}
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
                        onFocus={(e) => e.currentTarget.select()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && isLast && onAddQuoteRow) {
                            e.preventDefault()
                            onAddQuoteRow()
                          }
                        }}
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
    </>
  )
}
