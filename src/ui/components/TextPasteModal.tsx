import { useMemo, useState } from 'react'
import { ClipboardPaste, FileText, X } from 'lucide-react'
import { DEFAULT_RULES_PACK } from '@/rules'
import type { ShipmentContext } from '@/domain/audit/types'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import { parseFreightText, type ParsedChargeDraft } from '@/importers/textParser'
import { UI_TEXT, UNIT_LABELS, type Locale } from '../i18n'

interface TextPasteModalProps {
  locale: Locale
  target: 'bill' | 'quote'
  shipment: ShipmentContext
  onApply: (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => void
  onClose: () => void
}

const SAMPLE_BILL_TEXT = `40HQ 宁波-洛杉矶 费用确认单：
Ocean Freight All-In USD 2400 x3 @7.45
LSS 低硫油费 $120 x3 @7.45
THC 1150 RMB/柜 x3
DOC 文件费 550元 x3
AMS USD35/BL x3 @7.45
PSS 旺季附加费 $250 x3 @7.45`

const SAMPLE_QUOTE_TEXT = `Ocean Freight All-In $2400/柜 x3, THC 1150/柜 x3, DOC 450/票, AMS $35/BL, Seal 50/柜 x3`

export function TextPasteModal({
  locale,
  target,
  shipment,
  onApply,
  onClose,
}: TextPasteModalProps) {
  const t = UI_TEXT[locale]
  const [rawText, setRawText] = useState('')

  const drafts = useMemo(
    () =>
      parseFreightText(rawText, {
        defaultCurrency: shipment.settlementCurrency,
        shipment,
        rulesPack: DEFAULT_RULES_PACK,
      }),
    [rawText, shipment],
  )

  const taxonomyById = useMemo(
    () => new Map(DEFAULT_RULES_PACK.taxonomy.charges.map((c) => [c.id, c])),
    [],
  )

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="paste-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ClipboardPaste className="h-4.5 w-4.5 text-zinc-700" />
            <h2 id="paste-modal-title" className="text-sm font-semibold text-zinc-950">
              {target === 'bill' ? t.pasteModalTitleBill : t.pasteModalTitleQuote}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Close"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <p className="text-xs leading-relaxed text-zinc-600">{t.pasteHint}</p>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-700">
                {locale === 'zh' ? '原始文本 / 表格粘贴区' : 'Raw Text / Clipboard Input'}
              </span>
              <div className="flex items-center gap-1.5">
                {rawText.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRawText('')}
                    className="cursor-pointer rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                  >
                    {locale === 'zh' ? '清空' : 'Clear'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRawText(target === 'bill' ? SAMPLE_BILL_TEXT : SAMPLE_QUOTE_TEXT)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
                >
                  <FileText className="h-3.5 w-3.5 text-zinc-400" />
                  {t.loadSampleText}
                </button>
              </div>
            </div>
            <textarea
              autoFocus
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && drafts.length > 0) {
                  e.preventDefault()
                  onApply(drafts, 'replace')
                }
              }}
              placeholder={t.pastePlaceholder}
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 font-mono text-xs text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">{t.parsedPreview}</span>
              <span className="num-tabular rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                {t.parsedCount}: {drafts.length}
              </span>
            </div>

            {drafts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 py-6 text-center text-xs text-slate-400">
                {locale === 'zh'
                  ? '粘贴文本后将在此实时显示本地结构化解析结果'
                  : 'Parsed rows will preview here in real time'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">{t.colChargeName}</th>
                      <th className="px-2 py-2 font-semibold">{t.colCurrency}</th>
                      <th className="px-2 py-2 text-right font-semibold">{t.colUnitPrice}</th>
                      <th className="px-2 py-2 text-right font-semibold">{t.colQty}</th>
                      <th className="px-2 py-2 font-semibold">{t.colUnit}</th>
                      <th className="px-2 py-2 text-right font-semibold">{t.colBilledOrig}</th>
                      <th className="px-2 py-2 text-right font-semibold">{t.colFx}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {drafts.map((d) => {
                      const entry = d.canonicalId ? taxonomyById.get(d.canonicalId) : undefined
                      return (
                        <tr key={d.id} className="bg-white">
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{d.rawName}</div>
                            {entry ? (
                              <span className="inline-block rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                                {locale === 'zh' ? entry.nameZh : entry.nameEn}
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400">{t.unrecognized}</span>
                            )}
                          </td>
                          <td className="px-2 py-2 font-semibold text-slate-700">{d.currency}</td>
                          <td className="num-tabular px-2 py-2 text-right text-slate-900">{d.unitPrice}</td>
                          <td className="num-tabular px-2 py-2 text-right text-slate-900">{d.quantity}</td>
                          <td className="px-2 py-2 text-slate-600">{UNIT_LABELS[locale][d.unit]}</td>
                          <td className="num-tabular px-2 py-2 text-right font-semibold text-slate-900">
                            {formatMoney(toMinor(d.billedAmount, d.currency), d.currency)}
                          </td>
                          <td className="num-tabular px-2 py-2 text-right text-slate-600">
                            {d.billedFxRate ?? '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <span className="hidden text-[11px] text-zinc-400 sm:inline">
            {locale === 'zh' ? '快捷键：Ctrl / ⌘ + Enter 直接导入替换' : 'Shortcut: Ctrl / ⌘ + Enter to import'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              disabled={drafts.length === 0}
              onClick={() => onApply(drafts, 'append')}
              className="cursor-pointer rounded-md border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t.applyAppend} ({drafts.length})
            </button>
            <button
              type="button"
              disabled={drafts.length === 0}
              onClick={() => onApply(drafts, 'replace')}
              className="cursor-pointer rounded-md bg-zinc-950 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t.applyReplace} ({drafts.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
