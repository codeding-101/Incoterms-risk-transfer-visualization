import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Scale,
  Trash2,
} from 'lucide-react'
import type { ContainerSizeMode, CurrencyCode, RulesPack, TransportMode } from '@/rules/types'
import type { QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import {
  compareForwarderQuotes,
  type EvaluatedQuoteOffer,
  type ForwarderQuoteOffer,
} from '@/domain/quote/quoteComparator'
import { buildQuoteCompareHtmlReport } from '@/domain/quote/quoteHtmlReportExporter'
import { formatMoney } from '@/domain/primitives/money'
import { draftsToQuoteItems, parseFreightText } from '@/importers/textParser'
import {
  buildQuoteCompareSummaryText,
  buildQuoteCompareWorkbook,
} from '@/exporters/quoteCompareExport'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../../i18n'

const CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']

interface QuoteCompareViewProps {
  locale: Locale
  shipment: ShipmentContext
  offers: ForwarderQuoteOffer[]
  rulesPack: RulesPack
  onChangeShipment: (next: ShipmentContext) => void
  onChangeOffers: (next: ForwarderQuoteOffer[]) => void
  onLoadDemo: () => void
  onLockWinnerAsBaseline: (
    forwarderName: string,
    items: QuoteBaselineItem[],
    shipment: ShipmentContext,
  ) => void
  onSaveAsContractCard?: (
    forwarderName: string,
    items: QuoteBaselineItem[],
    shipment: ShipmentContext,
  ) => void
}

export function QuoteCompareView({
  locale,
  shipment,
  offers,
  rulesPack,
  onChangeShipment,
  onChangeOffers,
  onLoadDemo,
  onLockWinnerAsBaseline,
  onSaveAsContractCard,
}: QuoteCompareViewProps) {
  const [pasteOfferId, setPasteOfferId] = useState<string | null>(null)
  const [pasteBuffer, setPasteBuffer] = useState('')
  const [savedCardOfferId, setSavedCardOfferId] = useState<string | null>(null)
  const [copiedApproval, setCopiedApproval] = useState(false)
  const [exportingXlsx, setExportingXlsx] = useState(false)

  const ports = Object.entries(rulesPack.portBenchmarks.ports).filter(
    ([, p]) => p.role !== 'destination',
  )
  const result = useMemo(
    () =>
      compareForwarderQuotes({
        shipment,
        offers,
        rulesPack,
      }),
    [shipment, offers, rulesPack],
  )

  const ccy = result.settlementCurrency
  const offerMap = useMemo(() => new Map(offers.map((o) => [o.id, o])), [offers])

  const handleAddOffer = () => {
    if (offers.length >= 4) return
    const nextLetter = String.fromCharCode(65 + offers.length)
    onChangeOffers([
      ...offers,
      {
        id: `offer-${Date.now()}`,
        forwarderName: locale === 'zh' ? `${nextLetter} · 新增竞价货代` : `${nextLetter} · New Forwarder`,
        quotedFxRates: { USD: shipment.benchmarkFxRates.USD ?? 7.15 },
        items: [],
      },
    ])
  }

  const handleRemoveOffer = (id: string) => {
    if (offers.length <= 2) return
    onChangeOffers(offers.filter((o) => o.id !== id))
  }

  const handleUpdateOffer = (id: string, patch: Partial<ForwarderQuoteOffer>) => {
    onChangeOffers(offers.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  }

  const handleApplyWechatPaste = (offerId: string) => {
    const drafts = parseFreightText(pasteBuffer, {
      defaultCurrency: shipment.settlementCurrency,
      shipment,
      rulesPack,
    })
    if (drafts.length === 0) return

    const detectedFx = drafts.find((d) => d.billedFxRate && d.currency === 'USD')?.billedFxRate
    const rawOffer = offerMap.get(offerId)
    handleUpdateOffer(offerId, {
      items: draftsToQuoteItems(drafts, `qpk-${offerId}`),
      quotedFxRates: detectedFx
        ? { ...rawOffer?.quotedFxRates, USD: detectedFx }
        : rawOffer?.quotedFxRates,
    })
    setPasteOfferId(null)
    setPasteBuffer('')
  }

  const handleCopyApprovalText = async () => {
    const text = buildQuoteCompareSummaryText(result, shipment, locale)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopiedApproval(true)
    setTimeout(() => setCopiedApproval(false), 1800)
  }

  const handleExportCompareXlsx = async () => {
    setExportingXlsx(true)
    try {
      const blob = await buildQuoteCompareWorkbook(result, shipment, locale)
      triggerLocalDownload(
        blob,
        `FreightLint-Quote-PK-${new Date().toISOString().slice(0, 10)}.xlsx`,
      )
    } finally {
      setExportingXlsx(false)
    }
  }

  const handleExportCompareHtml = () => {
    const today = new Date().toISOString().slice(0, 10)
    const html = buildQuoteCompareHtmlReport({
      result,
      shipment,
      locale,
      generatedDate: today,
    })
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    triggerLocalDownload(blob, `FreightLint-Quote-Award-${today}.html`)
  }

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-950 text-white">
            <Scale className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-zinc-950">
                {locale === 'zh'
                  ? '多货代报价拉齐对比台（订舱前漏项与汇差核验）'
                  : 'Forwarder Quote Comparator (Pre-Booking Omission & FX Audit)'}
              </h1>
              <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                {ports.length} {locale === 'zh' ? '大亚太港口基准' : 'APAC Ports'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500">
              {locale === 'zh'
                ? '录入 2–4 家货代报价，自动统一币种与汇率、按起运港基准补估漏报的必备港杂，核算真实全包落地成本并锁定为事后审计基准。'
                : 'Paste quotes from 2–4 forwarders to normalize currencies/FX, estimate intentionally omitted mandatory origin charges, rank true landed cost, and lock winner as your audit baseline.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <FileText className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '载入 3 家货代比价示例' : 'Load 3-Forwarder Demo'}
          </button>
          <button
            type="button"
            onClick={() => void handleCopyApprovalText()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            {copiedApproval ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-zinc-400" />
            )}
            {copiedApproval
              ? locale === 'zh'
                ? '已复制审批摘要'
                : 'Copied!'
              : locale === 'zh'
                ? '复制审批摘要'
                : 'Copy Approval'}
          </button>
          <button
            type="button"
            disabled={exportingXlsx}
            onClick={() => void handleExportCompareXlsx()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
            {locale === 'zh' ? '导出比价表 (.xlsx)' : 'Export .xlsx'}
          </button>
          <button
            type="button"
            onClick={handleExportCompareHtml}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            <Download className="h-3.5 w-3.5 text-zinc-500" />
            {locale === 'zh' ? '导出离线 HTML' : 'Export HTML'}
          </button>
          <button
            type="button"
            disabled={offers.length >= 4}
            onClick={handleAddOffer}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            {locale === 'zh' ? '新增竞价方' : 'Add Forwarder'} ({offers.length}/4)
          </button>
        </div>
      </section>

      {/* Shared RFQ Baseline Parameters */}
      <section className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {locale === 'zh' ? '起运港（补估漏报基准）' : 'Origin Port (Benchmark)'}
          </span>
          <select
            value={shipment.originPortCode ?? 'CNNGB'}
            onChange={(e) =>
              onChangeShipment({ ...shipment, originPortCode: e.target.value || undefined })
            }
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
          >
            {ports.map(([code, p]) => (
              <option key={code} value={code}>
                {locale === 'zh' ? `${p.nameZh} (${code})` : p.nameEn}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">{locale === 'zh' ? '运输方式' : 'Mode'}</span>
          <select
            value={shipment.transportMode}
            onChange={(e) => {
              const mode = e.target.value as TransportMode
              onChangeShipment({
                ...shipment,
                transportMode: mode,
                containerSize:
                  mode === 'LCL'
                    ? 'LCL'
                    : mode === 'AIR' || mode === 'EXPRESS'
                      ? undefined
                      : '40HQ',
                actualGrossWeightKg:
                  mode === 'AIR' || mode === 'EXPRESS'
                    ? (shipment.actualGrossWeightKg ?? (mode === 'EXPRESS' ? 120 : 300))
                    : shipment.actualGrossWeightKg,
                volumetricRatioKgPerCbm:
                  mode === 'EXPRESS'
                    ? 200
                    : mode === 'AIR'
                      ? 167
                      : mode === 'LCL'
                        ? 1000
                        : shipment.volumetricRatioKgPerCbm,
              })
            }}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            <option value="FCL">FCL ({locale === 'zh' ? '海运整柜' : 'Ocean FCL'})</option>
            <option value="LCL">LCL ({locale === 'zh' ? '海运拼箱' : 'Ocean LCL'})</option>
            <option value="AIR">AIR ({locale === 'zh' ? '国际空运' : 'Air Freight'})</option>
            <option value="EXPRESS">EXPRESS ({locale === 'zh' ? '国际快递' : 'Courier'})</option>
            <option value="RAIL">RAIL ({locale === 'zh' ? '中欧班列' : 'CR Express'})</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">{locale === 'zh' ? '柜型' : 'Size'}</span>
          <select
            value={shipment.containerSize ?? '40HQ'}
            disabled={shipment.transportMode !== 'FCL' && shipment.transportMode !== 'RAIL'}
            onChange={(e) =>
              onChangeShipment({ ...shipment, containerSize: e.target.value as ContainerSizeMode })
            }
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:bg-slate-50 disabled:text-slate-400"
          >
            <option value="20GP">20GP</option>
            <option value="40HQ">40HQ / 40GP</option>
            <option value="40RF">{locale === 'zh' ? '40RF (冷柜)' : '40RF (Reefer)'}</option>
            <option value="LCL">LCL</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-slate-500">
            {shipment.transportMode === 'LCL'
              ? locale === 'zh'
                ? '货量 (CBM)'
                : 'Volume (CBM)'
              : shipment.transportMode === 'AIR' || shipment.transportMode === 'EXPRESS'
                ? locale === 'zh'
                  ? '计费重 (KG)'
                  : 'Chg Wt (KG)'
                : locale === 'zh'
                  ? '柜量 (Cntrs)'
                  : 'Containers'}
          </span>
          <input
            type="number"
            min={1}
            step={shipment.transportMode === 'LCL' ? '0.5' : '1'}
            value={
              shipment.transportMode === 'LCL'
                ? (shipment.volumeCbm ?? 1)
                : shipment.transportMode === 'AIR' || shipment.transportMode === 'EXPRESS'
                  ? (shipment.actualGrossWeightKg ?? 300)
                  : shipment.containerCount
            }
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const v = Math.max(0.5, Number(e.target.value) || 1)
              onChangeShipment(
                shipment.transportMode === 'LCL'
                  ? { ...shipment, volumeCbm: v }
                  : shipment.transportMode === 'AIR' || shipment.transportMode === 'EXPRESS'
                    ? { ...shipment, actualGrossWeightKg: v }
                    : { ...shipment, containerCount: Math.max(1, Math.trunc(v)) },
              )
            }}
            className="num-tabular rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-zinc-500">{locale === 'zh' ? '拉齐结算币种' : 'Compare CCY'}</span>
          <select
            value={shipment.settlementCurrency}
            onChange={(e) =>
              onChangeShipment({ ...shipment, settlementCurrency: e.target.value as CurrencyCode })
            }
            className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-zinc-500">
            {locale === 'zh' ? 'USD 市场基准汇率' : 'Benchmark USD FX'}
          </span>
          <input
            type="number"
            step="0.01"
            value={shipment.benchmarkFxRates.USD ?? 7.15}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) =>
              onChangeShipment({
                ...shipment,
                benchmarkFxRates: {
                  ...shipment.benchmarkFxRates,
                  USD: Number(e.target.value) || 7.15,
                },
              })
            }
            className="num-tabular rounded-md border border-zinc-200 px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>
      </section>

      {/* Ranked Forwarder Podium Cards */}
      <section
        className={`grid grid-cols-1 gap-4 ${
          result.offers.length === 2
            ? 'md:grid-cols-2'
            : result.offers.length === 3
              ? 'lg:grid-cols-3'
              : 'md:grid-cols-2 xl:grid-cols-4'
        }`}
      >
        {result.offers.map((ev: EvaluatedQuoteOffer) => {
          const rawOffer = offerMap.get(ev.offerId)!
          const isWinner = ev.offerId === result.winnerOfferId
          const isPasting = pasteOfferId === ev.offerId

          return (
            <article
              key={ev.offerId}
              className={`flex flex-col justify-between rounded-lg border bg-white p-4 ${
                isWinner
                  ? 'border-zinc-900 ring-1 ring-zinc-900/10'
                  : ev.isLowBallBait
                    ? 'border-red-200'
                    : 'border-zinc-200'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isWinner ? (
                      <span className="inline-flex items-center gap-1 rounded bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-white">
                        {locale === 'zh' ? '#1 综合底价最优' : '#1 True Lowest'}
                      </span>
                    ) : (
                      <span className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-zinc-600">
                        #{ev.trueRank}
                      </span>
                    )}

                    {ev.isLowBallBait && (
                      <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                        <AlertTriangle className="h-3 w-3" />
                        {locale === 'zh' ? '低报价漏项风险' : 'Omission Risk'}
                      </span>
                    )}
                  </div>

                  {offers.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveOffer(ev.offerId)}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Remove offer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Editable Forwarder Name */}
                <input
                  type="text"
                  value={rawOffer.forwarderName}
                  onChange={(e) =>
                    handleUpdateOffer(ev.offerId, { forwarderName: e.target.value })
                  }
                  className="mt-2 w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-sm font-bold text-slate-900 hover:border-slate-300 focus:border-teal-600 focus:bg-white focus:outline-none"
                />

                {/* Headline True Landed Cost */}
                <div className="mt-2 rounded-lg border border-slate-200/80 bg-white p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {locale === 'zh' ? '真实全包落地估算' : 'True Landed Est.'}
                    </span>
                    <span className="num-tabular text-lg font-extrabold text-slate-900">
                      {formatMoney(ev.trueLandedTotalMinor, ccy)}
                    </span>
                  </div>

                  <div className="num-tabular mt-2 space-y-1 border-t border-slate-100 pt-2 text-[11px]">
                    <div className="flex justify-between text-slate-600">
                      <span>{locale === 'zh' ? '表面报价合计' : 'Surface Quote'}</span>
                      <span>
                        {formatMoney(ev.quotedTotalMinor, ccy)} (#{ev.surfaceRank})
                      </span>
                    </div>
                    <div className="flex justify-between text-amber-800">
                      <span>
                        {locale === 'zh'
                          ? `漏报必备港杂 (${ev.omittedCharges.length}项)`
                          : `Omitted Fees (${ev.omittedCharges.length})`}
                      </span>
                      <span className="font-bold">
                        +{formatMoney(ev.estimatedOmissionsMinor, ccy)}
                      </span>
                    </div>
                    <div className="flex justify-between text-rose-700">
                      <span>{locale === 'zh' ? '其中暗含汇率溢价' : 'Hidden FX Markup'}</span>
                      <span className="font-semibold">
                        {formatMoney(ev.fxMarkupExtraMinor, ccy)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Editable Forwarder FX & Terms */}
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-zinc-500">{locale === 'zh' ? '报价汇率 USD' : 'Quote FX'}</span>
                    <input
                      type="number"
                      step="0.01"
                      value={rawOffer.quotedFxRates?.USD ?? shipment.benchmarkFxRates.USD ?? 7.15}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handleUpdateOffer(ev.offerId, {
                          quotedFxRates: {
                            ...rawOffer.quotedFxRates,
                            USD: Number(e.target.value) || 7.15,
                          },
                        })
                      }
                      className="num-tabular rounded border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-zinc-500">{locale === 'zh' ? '航程 (天)' : 'Transit (d)'}</span>
                    <input
                      type="number"
                      min={0}
                      value={rawOffer.transitDays ?? ''}
                      placeholder="16"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handleUpdateOffer(ev.offerId, {
                          transitDays: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="num-tabular rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-zinc-500">{locale === 'zh' ? '免箱期 (天)' : 'Free (d)'}</span>
                    <input
                      type="number"
                      min={0}
                      value={rawOffer.freeTimeDays ?? ''}
                      placeholder="14"
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handleUpdateOffer(ev.offerId, {
                          freeTimeDays: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="num-tabular rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </label>
                </div>

                {/* Inline WeChat Paste Box */}
                {isPasting && (
                  <div className="mt-2.5 space-y-2 rounded-lg border border-zinc-300 bg-zinc-50/70 p-2.5">
                    <textarea
                      autoFocus
                      rows={3}
                      value={pasteBuffer}
                      onChange={(e) => setPasteBuffer(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && pasteBuffer.trim()) {
                          e.preventDefault()
                          handleApplyWechatPaste(ev.offerId)
                        }
                      }}
                      placeholder={
                        locale === 'zh'
                          ? '粘贴此货代微信报价，如：O/F $2350 x2 @7.25, THC 1150 x2, DOC 450（Ctrl+Enter 直接解析）'
                          : 'Paste quote text: O/F $2350 x2 @7.25, THC 1150 x2, DOC 450 (Ctrl+Enter to apply)'
                      }
                      className="w-full rounded border border-zinc-200 bg-white p-2 font-mono text-[11px] focus:border-zinc-900 focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] text-zinc-400">Ctrl / ⌘ + Enter</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPasteOfferId(null)
                            setPasteBuffer('')
                          }}
                          className="cursor-pointer rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-100"
                        >
                          {locale === 'zh' ? '取消' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          disabled={!pasteBuffer.trim()}
                          onClick={() => handleApplyWechatPaste(ev.offerId)}
                          className="cursor-pointer rounded bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
                        >
                          {locale === 'zh' ? '解析并替换报价' : 'Parse & Apply'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Card Footer Actions */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setPasteOfferId(isPasting ? null : ev.offerId)
                    setPasteBuffer('')
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <ClipboardPaste className="h-3 w-3 text-zinc-400" />
                  {locale === 'zh' ? '粘贴文本报价' : 'Paste Quote'}
                </button>

                <div className="flex items-center gap-1.5">
                  {onSaveAsContractCard && (
                    <button
                      type="button"
                      disabled={rawOffer.items.length === 0}
                      onClick={() => {
                        onSaveAsContractCard(rawOffer.forwarderName, rawOffer.items, shipment)
                        setSavedCardOfferId(ev.offerId)
                        setTimeout(() => setSavedCardOfferId(null), 1800)
                      }}
                      title={
                        locale === 'zh'
                          ? '沉淀为长期协议价目表，供后续单票与月结 SOA 自动 R4 审计'
                          : 'Save as reusable Contract Rate Card for future SOA R4 audits'
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    >
                      {savedCardOfferId === ev.offerId ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <BookmarkPlus className="h-3 w-3 text-zinc-400" />
                      )}
                      {savedCardOfferId === ev.offerId
                        ? locale === 'zh'
                          ? '已入库'
                          : 'Saved'
                        : locale === 'zh'
                          ? '存协议库'
                          : 'Save Card'}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={rawOffer.items.length === 0}
                    onClick={() =>
                      onLockWinnerAsBaseline(rawOffer.forwarderName, rawOffer.items, {
                        ...shipment,
                        forwarderName: rawOffer.forwarderName,
                      })
                    }
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition disabled:opacity-40 ${
                      isWinner
                        ? 'bg-zinc-950 text-white hover:bg-zinc-800'
                        : 'border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
                    }`}
                  >
                    {locale === 'zh' ? '锁定为事前基准' : 'Lock as Baseline'}
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </section>

      {/* Side-by-Side Normalized Charge Matrix */}
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3">
          <h2 className="text-xs font-semibold text-zinc-900">
            {locale === 'zh'
              ? `逐科目拉齐比价矩阵（统一折合 ${ccy} · 虚线框为漏报必备项估算）`
              : `Normalized Side-by-Side Matrix (in ${ccy} · Amber = Estimated Omitted Mandatory Fee)`}
          </h2>
          {result.spreadMinor > 0 && (
            <span className="num-tabular rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs font-semibold text-zinc-800">
              {locale === 'zh' ? '选优综合差价 ' : 'Top vs High spread '}
              {formatMoney(result.spreadMinor, ccy)}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-semibold">
                  {locale === 'zh' ? '标准费用科目' : 'Normalized Charge'}
                </th>
                {result.offers.map((o) => (
                  <th key={o.offerId} className="px-3 py-2.5 text-right font-semibold">
                    <span className="text-slate-900">{o.forwarderName}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.matrixRows.map((row) => (
                <tr key={row.rowKey} className="bg-white hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-medium text-slate-800">
                    {locale === 'zh' ? row.labelZh : row.labelEn}
                    {row.isMandatory && (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                        {locale === 'zh' ? '必备项' : 'Mandatory'}
                      </span>
                    )}
                  </td>
                  {result.offers.map((o) => {
                    const val = row.byOfferMinor[o.offerId]
                    const omittedEst = row.omittedEstimateByOfferMinor[o.offerId]
                    return (
                      <td key={o.offerId} className="num-tabular px-3 py-2.5 text-right">
                        {val !== null && val !== undefined ? (
                          <span className="font-semibold text-slate-900">
                            {formatMoney(val, ccy)}
                          </span>
                        ) : omittedEst ? (
                          <span className="inline-block rounded border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                            {locale === 'zh' ? '漏报 预估 +' : 'Omitted +'}
                            {formatMoney(omittedEst, ccy)}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 text-xs">
              <tr>
                <td className="px-4 py-2 font-semibold text-slate-600">
                  {locale === 'zh' ? '表面报价合计' : 'Surface Quote Total'}
                </td>
                {result.offers.map((o) => (
                  <td key={o.offerId} className="num-tabular px-3 py-2 text-right font-semibold text-slate-700">
                    {formatMoney(o.quotedTotalMinor, ccy)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2 font-semibold text-amber-800">
                  {locale === 'zh' ? '+ 漏报必备港杂估算' : '+ Estimated Omitted Mandatory Fees'}
                </td>
                {result.offers.map((o) => (
                  <td key={o.offerId} className="num-tabular px-3 py-2 text-right font-bold text-amber-800">
                    +{formatMoney(o.estimatedOmissionsMinor, ccy)}
                  </td>
                ))}
              </tr>
              <tr className="bg-zinc-950 text-white">
                <td className="px-4 py-3 font-bold">
                  {locale === 'zh' ? '= 真实全包落地估算总价' : '= True Landed Total Estimate'}
                </td>
                {result.offers.map((o) => {
                  const winner = o.offerId === result.winnerOfferId
                  return (
                    <td
                      key={o.offerId}
                      className={`num-tabular px-3 py-3 text-right text-sm font-extrabold ${
                        winner ? 'text-emerald-300' : 'text-white'
                      }`}
                    >
                      {formatMoney(o.trueLandedTotalMinor, ccy)}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  )
}
