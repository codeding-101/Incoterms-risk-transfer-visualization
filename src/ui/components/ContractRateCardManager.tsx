import { useState } from 'react'
import {
  AlertTriangle,
  Check,
  ClipboardPaste,
  Edit3,
  Link2,
  Plus,
  RotateCcw,
  Save,
  ScrollText,
  Trash2,
} from 'lucide-react'
import type {
  BillingUnit,
  ContainerSizeMode,
  CurrencyCode,
  RulesPack,
  TransportMode,
} from '@/rules/types'
import type { DestinationRegion, QuoteBaselineItem } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import { draftsToQuoteItems, parseFreightText } from '@/importers/textParser'
import { encodeRuleShareHash } from '@/storage/shareLink'
import { UNIT_LABELS, type Locale } from '../i18n'

const CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']
const UNITS: BillingUnit[] = [
  'per_bl',
  'per_container',
  'per_cbm',
  'per_kg',
  'per_day',
  'per_shipment',
  'percentage',
]

interface ContractRateCardManagerProps {
  locale: Locale
  cards: ContractRateCard[]
  activeRulesPack: RulesPack
  onUpsertCard: (card: Omit<ContractRateCard, 'id' | 'updatedAt'> & { id?: string }) => void
  onDeleteCard: (id: string) => void
  onResetDefaults: () => void
}

interface DraftCardState {
  id?: string
  name: string
  forwarderName: string
  originPortCode: string
  destinationRegion: DestinationRegion | ''
  transportMode: TransportMode
  containerSize: ContainerSizeMode
  validFrom: string
  validTo: string
  fxMarkupLimitPct: number
  notes: string
  items: QuoteBaselineItem[]
}

function emptyDraft(): DraftCardState {
  const year = new Date().getFullYear()
  return {
    name: '',
    forwarderName: '',
    originPortCode: 'CNSHA',
    destinationRegion: '',
    transportMode: 'FCL',
    containerSize: '40HQ',
    validFrom: `${year}-01-01`,
    validTo: `${year}-12-31`,
    fxMarkupLimitPct: 1.5,
    notes: '',
    items: [
      {
        id: `rc-item-${Date.now()}`,
        rawName: 'Ocean Freight All-In',
        currency: 'USD',
        unitPrice: 2400,
        unit: 'per_container',
      },
    ],
  }
}

export function ContractRateCardManager({
  locale,
  cards,
  activeRulesPack,
  onUpsertCard,
  onDeleteCard,
  onResetDefaults,
}: ContractRateCardManagerProps) {
  const [editing, setEditing] = useState<DraftCardState | null>(null)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [sharedUrl, setSharedUrl] = useState<string | null>(null)
  const [copiedShare, setCopiedShare] = useState(false)

  const todayIso = new Date().toISOString().slice(0, 10)
  const ports = Object.entries(activeRulesPack.portBenchmarks.ports).filter(
    ([, p]) => p.role !== 'destination',
  )

  const startEdit = (card: ContractRateCard) => {
    setEditing({
      id: card.id,
      name: card.name,
      forwarderName: card.forwarderName,
      originPortCode: card.originPortCode ?? '',
      destinationRegion: card.destinationRegion ?? '',
      transportMode: card.transportMode,
      containerSize: card.containerSize ?? (card.transportMode === 'LCL' ? 'LCL' : '40HQ'),
      validFrom: card.validFrom ?? '',
      validTo: card.validTo ?? '',
      fxMarkupLimitPct: Number(((card.fxMarkupLimitBps ?? 150) / 100).toFixed(2)),
      notes: card.notes ?? '',
      items: card.items.map((i) => ({ ...i })),
    })
    setPasteOpen(false)
    setPasteText('')
  }

  const handleSaveDraft = () => {
    if (!editing) return
    const trimmedName = editing.name.trim() || `${editing.forwarderName.trim() || 'Forwarder'} · ${editing.transportMode}`
    onUpsertCard({
      id: editing.id,
      name: trimmedName,
      forwarderName: editing.forwarderName.trim() || trimmedName,
      originPortCode: editing.originPortCode || undefined,
      destinationRegion: editing.destinationRegion || undefined,
      transportMode: editing.transportMode,
      containerSize: editing.transportMode === 'AIR' ? undefined : editing.containerSize,
      validFrom: editing.validFrom || undefined,
      validTo: editing.validTo || undefined,
      fxMarkupLimitBps: Math.max(0, Math.round(editing.fxMarkupLimitPct * 100)),
      notes: editing.notes.trim() || undefined,
      items: editing.items.filter((i) => i.rawName.trim().length > 0),
    })
    setEditing(null)
  }

  const handleApplyPasteToDraft = () => {
    if (!editing) return
    const drafts = parseFreightText(pasteText, {
      defaultCurrency: 'CNY',
      rulesPack: activeRulesPack,
    })
    if (drafts.length === 0) return
    const items = draftsToQuoteItems(drafts, 'rc-paste')
    setEditing({ ...editing, items })
    setPasteOpen(false)
    setPasteText('')
  }

  const handleShareAllCards = async () => {
    if (cards.length === 0) return
    const hash = await encodeRuleShareHash(
      {},
      locale === 'zh'
        ? `公司签约货代协议价目表 (${cards.length} 套)`
        : `Team Contract Rate Cards (${cards.length})`,
      cards,
    )
    const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`
    setSharedUrl(fullUrl)
    try {
      await navigator.clipboard.writeText(fullUrl)
      setCopiedShare(true)
      setTimeout(() => setCopiedShare(false), 2000)
    } catch {
      // user can still copy from input
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/80 px-4 py-3">
        <div className="text-xs text-zinc-900">
          <p className="font-semibold">
            {locale === 'zh'
              ? `已保存长期协议价目表库（${cards.length} 套）`
              : `Saved Contract Rate Card Library (${cards.length})`}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {locale === 'zh'
              ? '自动用于「月结 SOA」批量 R4 涨价/未报项核查与「单票审计」一键套用；支持零服务器 #Hash 链接共享。'
              : 'Auto-matched in Monthly SOA R4 batch audits & 1-click Single Bill baselines. Shareable via zero-server #hash links.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setEditing(emptyDraft())
              setPasteOpen(false)
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
          >
            <Plus className="h-3.5 w-3.5" />
            {locale === 'zh' ? '新建协议价目表' : 'New Rate Card'}
          </button>

          <button
            type="button"
            disabled={cards.length === 0}
            onClick={() => void handleShareAllCards()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
          >
            {copiedShare ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5 text-zinc-400" />}
            {copiedShare
              ? locale === 'zh'
                ? '已复制协议分享链接'
                : 'Copied Link!'
              : locale === 'zh'
                ? '分享全部协议给团队'
                : 'Share Cards via Link'}
          </button>

          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
          >
            <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '还原默认示例' : 'Reset Samples'}
          </button>
        </div>
      </div>

      {sharedUrl && (
        <div className="rounded-lg border border-zinc-200 bg-white p-3 text-xs">
          <p className="font-semibold text-zinc-900">
            {locale === 'zh'
              ? `零服务器协议库分享链接（约 ${(sharedUrl.length / 1024).toFixed(1)} KB · 纯 URL #Hash 传输）：`
              : `Zero-Server Rate Card Share Link (~${(sharedUrl.length / 1024).toFixed(1)} KB · fragment-only):`}
          </p>
          <input
            type="text"
            readOnly
            value={sharedUrl}
            onFocus={(e) => e.target.select()}
            className="mt-1.5 w-full rounded border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[10px] text-zinc-700"
          />
        </div>
      )}

      {/* Inline Editor Form */}
      {editing && (
        <div className="space-y-3 rounded-lg border-2 border-zinc-900 bg-white p-4">
          <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
              <ScrollText className="h-4 w-4 text-zinc-500" />
              {editing.id
                ? locale === 'zh'
                  ? '编辑协议价目表'
                  : 'Edit Contract Rate Card'
                : locale === 'zh'
                  ? '新建长期协议价目表'
                  : 'Create Contract Rate Card'}
            </h3>
            <button
              type="button"
              onClick={() => setPasteOpen((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '粘贴文本协议报价' : 'Paste Contract Text'}
            </button>
          </div>

          {pasteOpen && (
            <div className="space-y-2 rounded-md border border-zinc-200 bg-zinc-50 p-3">
              <textarea
                rows={3}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={
                  locale === 'zh'
                    ? '粘贴货代发来的协议价目，如：O/F All-In $2350/柜, THC 1150/柜, DOC 450/票, AMS $35/票'
                    : 'Paste contract quote text, e.g.: O/F All-In $2350/cntr, THC 1150, DOC 450/BL'
                }
                className="w-full rounded border border-zinc-200 bg-white p-2 font-mono text-xs focus:border-zinc-900 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPasteOpen(false)}
                  className="cursor-pointer rounded border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-600"
                >
                  {locale === 'zh' ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleApplyPasteToDraft}
                  className="cursor-pointer rounded bg-zinc-950 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                >
                  {locale === 'zh' ? '解析填充协议明细' : 'Parse Into Items'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '协议名称' : 'Card Name'}</span>
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder={locale === 'zh' ? '如：2026 美西 40HQ 年度合约' : 'e.g. 2026 USWC 40HQ Contract'}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '签约货代名称' : 'Forwarder'}</span>
              <input
                type="text"
                value={editing.forwarderName}
                onChange={(e) => setEditing({ ...editing, forwarderName: e.target.value })}
                placeholder="Pacific Link Freight"
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '适用起运港' : 'Origin Port'}</span>
              <select
                value={editing.originPortCode}
                onChange={(e) => setEditing({ ...editing, originPortCode: e.target.value })}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">{locale === 'zh' ? '不限港口 (通用)' : 'Any Origin Port'}</option>
                {ports.map(([code, p]) => (
                  <option key={code} value={code}>
                    {locale === 'zh' ? `${p.nameZh} (${code})` : `${p.nameEn} (${code})`}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-500">{locale === 'zh' ? '运输方式' : 'Mode'}</span>
                <select
                  value={editing.transportMode}
                  onChange={(e) => {
                    const mode = e.target.value as TransportMode
                    setEditing({
                      ...editing,
                      transportMode: mode,
                      containerSize: mode === 'LCL' ? 'LCL' : '40HQ',
                    })
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  <option value="FCL">FCL</option>
                  <option value="LCL">LCL</option>
                  <option value="AIR">AIR</option>
                  <option value="EXPRESS">EXPRESS</option>
                  <option value="RAIL">RAIL</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-500">{locale === 'zh' ? '柜型' : 'Size'}</span>
                <select
                  value={editing.containerSize}
                  disabled={editing.transportMode !== 'FCL' && editing.transportMode !== 'RAIL'}
                  onChange={(e) =>
                    setEditing({ ...editing, containerSize: e.target.value as ContainerSizeMode })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 disabled:bg-slate-50"
                >
                  <option value="40HQ">40HQ</option>
                  <option value="40GP">40GP</option>
                  <option value="20GP">20GP</option>
                  <option value="40RF">40RF</option>
                  <option value="LCL">LCL</option>
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '适用目的航线' : 'Destination Lane'}
              </span>
              <select
                value={editing.destinationRegion}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    destinationRegion: e.target.value as DestinationRegion | '',
                  })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">{locale === 'zh' ? '不限航线 (通用)' : 'Any Trade Lane'}</option>
                <option value="US_WEST">US West (美西)</option>
                <option value="US_EAST">US East (美东)</option>
                <option value="EUROPE">Europe (欧洲)</option>
                <option value="UK">UK (英国)</option>
                <option value="CANADA">Canada (加拿大)</option>
                <option value="JAPAN">Japan (日本)</option>
                <option value="SE_ASIA">SE Asia (东南亚)</option>
                <option value="AUSTRALIA">Australia (澳新)</option>
                <option value="MIDDLE_EAST">Middle East (中东)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '生效起始日' : 'Valid From'}</span>
              <input
                type="date"
                value={editing.validFrom}
                onChange={(e) => setEditing({ ...editing, validFrom: e.target.value })}
                className="rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs text-slate-800"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '有效期截止日' : 'Valid To'}</span>
              <input
                type="date"
                value={editing.validTo}
                onChange={(e) => setEditing({ ...editing, validTo: e.target.value })}
                className="rounded-lg border border-slate-200 px-2 py-1.5 font-mono text-xs text-slate-800"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '允许汇差上限 (%)' : 'FX Cap (%)'}</span>
              <input
                type="number"
                min={0}
                step="0.1"
                value={editing.fxMarkupLimitPct}
                onChange={(e) =>
                  setEditing({ ...editing, fxMarkupLimitPct: Math.max(0, Number(e.target.value) || 0) })
                }
                className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">{locale === 'zh' ? '合约备注' : 'Notes'}</span>
              <input
                type="text"
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                placeholder={locale === 'zh' ? '如：免箱期 14 天' : 'e.g. 14d combined free time'}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800"
              />
            </label>
          </div>

          {/* Contract Fee Lines */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                {locale === 'zh' ? `协议费用条目 (${editing.items.length})` : `Contract Items (${editing.items.length})`}
              </span>
              <button
                type="button"
                onClick={() =>
                  setEditing({
                    ...editing,
                    items: [
                      ...editing.items,
                      {
                        id: `rc-i-${Date.now()}`,
                        rawName: '',
                        currency: 'CNY',
                        unitPrice: 0,
                        unit: editing.transportMode === 'LCL' ? 'per_cbm' : editing.transportMode === 'AIR' ? 'per_kg' : 'per_bl',
                      },
                    ],
                  })
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3 w-3" />
                {locale === 'zh' ? '加一行' : 'Add Item'}
              </button>
            </div>

            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/60 p-2">
              {editing.items.map((item, idx) => (
                <div key={item.id} className="grid grid-cols-12 items-center gap-1.5 text-xs">
                  <input
                    type="text"
                    value={item.rawName}
                    onChange={(e) => {
                      const next = [...editing.items]
                      next[idx] = { ...item, rawName: e.target.value }
                      setEditing({ ...editing, items: next })
                    }}
                    placeholder={locale === 'zh' ? '费用名称 (如 THC / DOC)' : 'Charge name'}
                    className="col-span-5 rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                  <select
                    value={item.currency}
                    onChange={(e) => {
                      const next = [...editing.items]
                      next[idx] = { ...item, currency: e.target.value as CurrencyCode }
                      setEditing({ ...editing, items: next })
                    }}
                    className="col-span-2 rounded border border-slate-200 bg-white px-1.5 py-1 text-xs"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={item.unitPrice}
                    onChange={(e) => {
                      const next = [...editing.items]
                      next[idx] = { ...item, unitPrice: Number(e.target.value) || 0 }
                      setEditing({ ...editing, items: next })
                    }}
                    className="num-tabular col-span-2 rounded border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold"
                  />
                  <select
                    value={item.unit}
                    onChange={(e) => {
                      const next = [...editing.items]
                      next[idx] = { ...item, unit: e.target.value as BillingUnit }
                      setEditing({ ...editing, items: next })
                    }}
                    className="col-span-2 rounded border border-slate-200 bg-white px-1 py-1 text-[11px]"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {UNIT_LABELS[locale][u]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        items: editing.items.filter((_, i) => i !== idx),
                      })
                    }
                    className="col-span-1 flex cursor-pointer justify-center rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    aria-label="Delete item"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {locale === 'zh' ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleSaveDraft}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Save className="h-3.5 w-3.5" />
              {locale === 'zh' ? '保存协议价目表' : 'Save Rate Card'}
            </button>
          </div>
        </div>
      )}

      {/* Saved Cards Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {cards.map((card) => {
          const isExpired = Boolean(card.validTo && card.validTo < todayIso)
          return (
            <div
              key={card.id}
              className={`flex flex-col justify-between rounded-xl border p-4 ${
                isExpired ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200 bg-white'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">{card.name}</h4>
                    <p className="mt-0.5 text-[11px] text-slate-500">{card.forwarderName}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                      {card.originPortCode || 'ANY'} · {card.transportMode}
                      {card.transportMode === 'FCL' && card.containerSize ? ` ${card.containerSize}` : ''}
                    </span>
                    {isExpired && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        <AlertTriangle className="h-3 w-3" />
                        {locale === 'zh' ? '已过期' : 'Expired'}
                      </span>
                    )}
                  </div>
                </div>

                {(card.validFrom || card.validTo) && (
                  <p className="mt-1.5 font-mono text-[10px] text-slate-400">
                    {locale === 'zh' ? '有效期：' : 'Valid: '}
                    {card.validFrom || '—'} → {card.validTo || '—'} · FX ≤ +
                    {((card.fxMarkupLimitBps ?? 150) / 100).toFixed(1)}%
                  </p>
                )}

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {card.items.slice(0, 6).map((item) => (
                    <span
                      key={item.id}
                      className="num-tabular rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700"
                    >
                      {item.rawName}: <span className="font-bold">{item.currency} {item.unitPrice}</span>
                    </span>
                  ))}
                  {card.items.length > 6 && (
                    <span className="text-[10px] text-slate-400">+{card.items.length - 6}</span>
                  )}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-2.5">
                <button
                  type="button"
                  onClick={() => startEdit(card)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3 w-3" />
                  {locale === 'zh' ? '编辑' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteCard(card.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3 w-3" />
                  {locale === 'zh' ? '删除' : 'Delete'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
