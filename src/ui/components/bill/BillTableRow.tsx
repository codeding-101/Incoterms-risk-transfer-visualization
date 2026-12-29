import { Fragment } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Info,
  ShieldBan,
  Tag,
  Trash2,
  Wand2,
} from 'lucide-react'
import type { BillingUnit, ChargeTaxonomyPack, CurrencyCode } from '@/rules'
import type { InputGuardrailIssue } from '@/domain/audit/inputGuardrails'
import type { BillLineItem, LineAuditSummary, ShipmentContext } from '@/domain/audit/types'
import { formatMoney } from '@/domain/primitives/money'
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

interface BillTableRowProps {
  locale: Locale
  item: BillLineItem
  shipment: ShipmentContext
  settlementCurrency: CurrencyCode
  summary?: LineAuditSummary
  severity: 'error' | 'warning' | 'advisory' | 'clean'
  isSelected: boolean
  isBlockedFlash: boolean
  isLearningAlias: boolean
  rowGuardrails: InputGuardrailIssue[]
  taxonomy: ChargeTaxonomyPack
  onSelect: () => void
  onUpdate: (patch: Partial<BillLineItem>, autoRecalcOrig?: boolean) => void
  onDelete: () => void
  onQuickBlock?: () => void
  onStartLearnAlias?: () => void
  onCancelLearnAlias: () => void
  onCommitLearnAlias?: (canonicalId: string) => void
  onEnterAddRow?: () => void
}

export function BillTableRow({
  locale,
  item,
  shipment,
  settlementCurrency,
  summary,
  severity,
  isSelected,
  isBlockedFlash,
  isLearningAlias,
  rowGuardrails,
  taxonomy,
  onSelect,
  onUpdate,
  onDelete,
  onQuickBlock,
  onStartLearnAlias,
  onCancelLearnAlias,
  onCommitLearnAlias,
  onEnterAddRow,
}: BillTableRowProps) {
  const t = UI_TEXT[locale]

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
    <Fragment>
      <tr
        id={`bill-row-${item.id}`}
        onClick={onSelect}
        className={`cursor-pointer transition ${borderClass} ${
          isSelected ? 'bg-zinc-100/80' : 'bg-white hover:bg-zinc-50/70'
        }`}
      >
        <td className="px-2.5 py-2.5">
          <input
            type="text"
            list="freightlint-charge-glossary"
            value={item.rawName}
            placeholder={
              locale === 'zh'
                ? '输入费用名 (支持联想如 THC / DOC / EU ETS)'
                : 'Charge name (type to autocomplete)'
            }
            onChange={(e) => onUpdate({ rawName: e.target.value })}
            className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-medium leading-snug text-zinc-950 hover:border-zinc-200 focus:border-zinc-900 focus:bg-white focus:outline-none"
          />
          <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1">
            {summary?.canonicalId ? (
              <span className="inline-block whitespace-nowrap rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500">
                {locale === 'zh' ? summary.canonicalNameZh : summary.canonicalNameEn}
              </span>
            ) : isLearningAlias && onCommitLearnAlias ? (
              <select
                autoFocus
                defaultValue=""
                onClick={(e) => e.stopPropagation()}
                onBlur={onCancelLearnAlias}
                onChange={(e) => {
                  const cid = e.target.value
                  if (cid) onCommitLearnAlias(cid)
                  onCancelLearnAlias()
                }}
                className="max-w-[200px] rounded border border-zinc-900 bg-white px-1.5 py-0.5 text-[11px] font-medium text-zinc-900 focus:outline-none"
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
                <span className="text-[11px] text-zinc-400">{t.unrecognized}</span>
                {onStartLearnAlias && item.rawName.trim().length >= 2 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onStartLearnAlias()
                    }}
                    title={
                      locale === 'zh'
                        ? '将此货代自定义费名永久归类到标准科目，即时解锁 R2/R3/R4/R6 与 ERP 科目映射'
                        : 'Learn this custom charge name into a canonical taxonomy entry'
                    }
                    className="inline-flex cursor-pointer items-center gap-0.5 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 transition hover:border-zinc-900 hover:bg-zinc-900 hover:text-white"
                  >
                    <Tag className="h-2.5 w-2.5" />
                    {locale === 'zh' ? '归类学习' : 'Map Alias'}
                  </button>
                )}
              </>
            )}
          </div>
        </td>

        <td className="px-0.5 py-2.5">
          <select
            value={item.currency}
            onChange={(e) => onUpdate({ currency: e.target.value as CurrencyCode }, true)}
            className="h-8 rounded border border-zinc-200 bg-white px-1 text-xs font-medium text-zinc-800 focus:border-zinc-900 focus:outline-none"
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </td>

        <td className="px-0.5 py-2.5">
          <input
            type="number"
            step="any"
            value={item.unitPrice}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onUpdate({ unitPrice: Number(e.target.value) || 0 }, true)}
            className={`num-tabular h-8 w-full min-w-[54px] rounded border px-1 text-right text-[13px] text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('unitPrice')}`}
          />
        </td>

        <td className="px-0.5 py-2.5">
          <input
            type="number"
            step="any"
            min={0}
            value={item.quantity}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onUpdate({ quantity: Number(e.target.value) || 0 }, true)}
            className={`num-tabular h-8 w-full min-w-[36px] rounded border px-1 text-right text-[13px] text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('quantity')}`}
          />
        </td>

        <td className="px-0.5 py-2.5">
          <select
            value={item.unit}
            onChange={(e) => onUpdate({ unit: e.target.value as BillingUnit })}
            className={`h-8 w-full min-w-[86px] whitespace-nowrap rounded border px-1 text-xs text-zinc-700 focus:border-zinc-900 focus:outline-none ${fieldTone('unit')}`}
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {UNIT_LABELS[locale][u]}
              </option>
            ))}
          </select>
        </td>

        <td className="px-0.5 py-2.5">
          <input
            type="number"
            step="any"
            value={item.billedAmount}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onEnterAddRow) {
                e.preventDefault()
                onEnterAddRow()
              }
            }}
            title={
              onEnterAddRow
                ? locale === 'zh'
                  ? '按 Enter 在末尾快速新增一行费用'
                  : 'Press Enter to append a new row'
                : undefined
            }
            onChange={(e) => onUpdate({ billedAmount: Number(e.target.value) || 0 })}
            className={`num-tabular h-8 w-full min-w-[56px] rounded border px-1 text-right text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none ${fieldTone('billedAmount')}`}
          />
        </td>

        <td className="px-0.5 py-2.5">
          {item.currency === shipment.settlementCurrency ? (
            <span className="num-tabular block text-right text-xs text-zinc-400">1.00</span>
          ) : (
            <input
              type="number"
              step="0.01"
              min={0}
              value={item.billedFxRate ?? ''}
              placeholder={String(shipment.benchmarkFxRates[item.currency] ?? 1)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const v = Number(e.target.value)
                onUpdate({
                  billedFxRate: e.target.value === '' || !Number.isFinite(v) ? undefined : v,
                })
              }}
              className={`num-tabular h-8 w-full min-w-[44px] rounded border px-1 text-right text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none ${fieldTone('fx')}`}
            />
          )}
        </td>

        <td className="num-tabular whitespace-nowrap px-1.5 py-2.5 text-right text-[13px] font-semibold text-zinc-950">
          {summary ? formatMoney(summary.billedSettlementMinor, settlementCurrency) : '—'}
        </td>

        <td className="px-1 py-2.5">
          {severity === 'clean' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              {t.cleanRow}
            </span>
          )}
          {severity === 'error' && summary && (
            <div>
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-red-200 bg-red-50/90 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                <AlertOctagon className="h-3 w-3" />
                {summary.findings.length}{' '}
                {locale === 'zh' ? '项异常' : summary.findings.length === 1 ? 'issue' : 'issues'}
              </span>
              {summary.hardDisputedMinor > 0 && (
                <div className="num-tabular mt-1 whitespace-nowrap text-xs font-semibold text-red-700">
                  −{formatMoney(summary.hardDisputedMinor, settlementCurrency)}
                </div>
              )}
            </div>
          )}
          {severity === 'warning' && summary && (
            <div>
              <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50/90 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="h-3 w-3" />
                {summary.findings.length} {locale === 'zh' ? '项预警' : 'warn'}
              </span>
              {summary.hardDisputedMinor > 0 && (
                <div className="num-tabular mt-1 text-xs font-semibold text-amber-800">
                  −{formatMoney(summary.hardDisputedMinor, settlementCurrency)}
                </div>
              )}
            </div>
          )}
          {severity === 'advisory' && summary && (
            <span className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
              <Info className="h-3 w-3" />
              {locale === 'zh' ? '参考' : 'Advice'}
            </span>
          )}
        </td>

        <td className="px-1 py-2 text-center">
          <div className="inline-flex items-center gap-0.5">
            {onQuickBlock && item.rawName.trim().length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onQuickBlock()
                }}
                title={
                  locale === 'zh'
                    ? '将此费用一键加入企业 R14 禁收红线'
                    : 'Block this charge as a permanent R14 company policy'
                }
                className={`cursor-pointer rounded p-1 transition ${
                  isBlockedFlash
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'text-zinc-400 hover:bg-zinc-100 hover:text-red-700'
                }`}
                aria-label="Block as R14 policy"
              >
                {isBlockedFlash ? (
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
                onDelete()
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
                          'quantity' in g.quickFixPatch! || 'unitPrice' in g.quickFixPatch!
                        onUpdate(g.quickFixPatch!, needsOrigRecalc)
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
}
