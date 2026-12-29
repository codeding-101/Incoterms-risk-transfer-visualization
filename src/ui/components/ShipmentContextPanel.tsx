import { Suspense, lazy, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import {
  DEFAULT_RULES_PACK,
  type ContainerSizeMode,
  type CurrencyCode,
  type IncotermCode,
  type RulesPack,
  type TradeParty,
  type TransportMode,
} from '@/rules'
import {
  clampSafeNumber,
  EXTREME_LIMITS,
  getPlausibleFxBand,
  validateShipmentGuardrails,
} from '@/domain/audit/inputGuardrails'
import type { BillLineItem, DestinationRegion, ShipmentContext } from '@/domain/audit/types'
import { computeChargeableMetrics } from '@/domain/audit/rules/chargeableWeightRule'
import { fetchPublicBenchmarkFxRates } from '@/importers/fxFetcher'
import { UI_TEXT, type Locale } from '../i18n'

const CargoPackingDrawer = lazy(() =>
  import('./CargoPackingDrawer').then((m) => ({ default: m.CargoPackingDrawer })),
)
const ThreeWayReconcileDrawer = lazy(() =>
  import('./ThreeWayReconcileDrawer').then((m) => ({ default: m.ThreeWayReconcileDrawer })),
)

const DESTINATION_REGIONS: Array<{ id: DestinationRegion; zh: string; en: string }> = [
  { id: 'US_WEST', zh: '美西 (USWC)', en: 'US West Coast' },
  { id: 'US_EAST', zh: '美东 (USEC)', en: 'US East Coast' },
  { id: 'EUROPE', zh: '欧洲大陆 (EU)', en: 'Europe (EU)' },
  { id: 'UK', zh: '英国 (UK)', en: 'United Kingdom' },
  { id: 'CANADA', zh: '加拿大 (CA)', en: 'Canada' },
  { id: 'JAPAN', zh: '日本 (JP)', en: 'Japan' },
  { id: 'SE_ASIA', zh: '东南亚 (SEA)', en: 'Southeast Asia' },
  { id: 'AUSTRALIA', zh: '澳新 (AU/NZ)', en: 'Australia / NZ' },
  { id: 'MIDDLE_EAST', zh: '中东 / 红海 (ME)', en: 'Middle East / Red Sea' },
  { id: 'OTHER', zh: '其他航线', en: 'Other Lane' },
]

const INCOTERMS: IncotermCode[] = [
  'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP',
]
const CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']

interface ShipmentContextPanelProps {
  locale: Locale
  shipment: ShipmentContext
  billItems?: BillLineItem[]
  rulesPack?: RulesPack
  onChange: (next: ShipmentContext) => void
}

export function ShipmentContextPanel({
  locale,
  shipment,
  billItems = [],
  rulesPack = DEFAULT_RULES_PACK,
  onChange,
}: ShipmentContextPanelProps) {
  const [expanded, setExpanded] = useState(true)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showPackingCalc, setShowPackingCalc] = useState(false)
  const [showThreeWay, setShowThreeWay] = useState(false)
  const [fxLoading, setFxLoading] = useState(false)
  const [fxNote, setFxNote] = useState<string | null>(null)
  const t = UI_TEXT[locale]
  const allPorts = Object.entries(rulesPack.portBenchmarks.ports)
  const originPorts = allPorts.filter(([, entry]) => entry.role !== 'destination')
  const destPorts = allPorts.filter(([, entry]) => entry.role === 'destination')
  const cwMetrics = computeChargeableMetrics(shipment)
  const shipmentGuardrails = useMemo(() => validateShipmentGuardrails(shipment), [shipment])
  const fxIssueFor = (ccy: CurrencyCode) =>
    shipmentGuardrails.find((g) => g.field === 'fx' && g.currency === ccy)
  const hasAdvancedGuardrail = shipmentGuardrails.some(
    (g) => g.field === 'fx' && g.currency === 'EUR',
  )
  const advancedSummaryChips = useMemo(() => {
    const chips: string[] = []
    if (shipment.destinationPortCode) chips.push(`POD ${shipment.destinationPortCode}`)
    if (shipment.destinationRegion) {
      const regionEntry = DESTINATION_REGIONS.find((r) => r.id === shipment.destinationRegion)
      if (regionEntry) chips.push(locale === 'zh' ? regionEntry.zh.split(' ')[0]! : regionEntry.en)
    }
    if (shipment.shipmentDate) chips.push(`ETD ${shipment.shipmentDate}`)
    if (shipment.benchmarkFxRates.EUR !== undefined) chips.push(`EUR ${shipment.benchmarkFxRates.EUR}`)
    chips.push(
      `${locale === 'zh' ? '汇差' : 'FX'} ${Number(((shipment.fxMarkupThresholdBps ?? 150) / 100).toFixed(2))}%`,
    )
    return chips
  }, [
    locale,
    shipment.destinationPortCode,
    shipment.destinationRegion,
    shipment.shipmentDate,
    shipment.benchmarkFxRates.EUR,
    shipment.fxMarkupThresholdBps,
  ])

  const update = <K extends keyof ShipmentContext>(key: K, value: ShipmentContext[K]) => {
    onChange({ ...shipment, [key]: value })
  }

  const updateFx = (ccy: CurrencyCode, raw: string) => {
    const parsed = Number(raw)
    const nextRates = { ...shipment.benchmarkFxRates }
    if (raw.trim() === '' || !Number.isFinite(parsed)) {
      delete nextRates[ccy]
    } else {
      nextRates[ccy] = clampSafeNumber(parsed, {
        min: 0,
        max: EXTREME_LIMITS.MAX_FX_RATE,
      })
    }
    onChange({ ...shipment, benchmarkFxRates: nextRates })
  }

  const handleFetchPublicFx = async () => {
    setFxLoading(true)
    setFxNote(null)
    try {
      const res = await fetchPublicBenchmarkFxRates(shipment.settlementCurrency)
      onChange({
        ...shipment,
        benchmarkFxRates: { ...shipment.benchmarkFxRates, ...res.rates },
      })
      setFxNote(`${res.provider} (${res.sourceDate})`)
    } catch {
      setFxNote(
        locale === 'zh'
          ? '离线或无法访问 ECB 汇率源，请继续手动输入'
          : 'Offline / FX API unreachable — enter rates manually',
      )
    } finally {
      setFxLoading(false)
    }
  }

  return (
    <section className="rounded-lg border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left transition hover:bg-zinc-50/60"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-zinc-400" />
          <h2 className="text-sm font-semibold tracking-tight text-zinc-950">
            {t.shipmentContextTitle}
          </h2>
          <span className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs font-medium text-zinc-700">
            {shipment.incoterm} · {shipment.userRole === 'seller' ? t.seller : t.buyer}
          </span>
          {shipment.shipmentRef && (
            <span className="rounded bg-zinc-100 px-2 py-0.5 font-mono text-xs font-medium text-zinc-800">
              {shipment.shipmentRef}
            </span>
          )}
          {shipment.forwarderName && (
            <span className="hidden text-xs text-zinc-500 md:inline">
              {shipment.forwarderName}
            </span>
          )}
          <span className="rounded border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-600">
            {shipment.transportMode === 'LCL'
              ? `LCL ${shipment.volumeCbm ?? 1} CBM / ${shipment.blCount} B/L`
              : shipment.transportMode === 'AIR'
                ? `AIR ${shipment.actualGrossWeightKg ?? 0} KG / ${shipment.blCount} AWB`
                : shipment.transportMode === 'EXPRESS'
                  ? `EXPRESS ${shipment.actualGrossWeightKg ?? 0} KG / ${shipment.blCount} AWB`
                  : shipment.transportMode === 'RAIL'
                    ? `RAIL ${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} SMGS`
                    : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} B/L`}
          </span>
          {shipment.isNominatedForwarder && (
            <span className="rounded border border-amber-200 bg-amber-50/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
              {locale === 'zh' ? '指定货代加严模式' : 'Nominated Forwarder'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation()
              setShowThreeWay((prev) => !prev)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                setShowThreeWay((prev) => !prev)
              }
            }}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              showThreeWay
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950'
            }`}
          >
            <FileCheck2 className="h-3 w-3" />
            {locale === 'zh' ? '三单对碰 (装箱单)' : '3-Way Match'}
          </span>
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation()
              setShowPackingCalc((prev) => !prev)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                setShowPackingCalc((prev) => !prev)
              }
            }}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              showPackingCalc
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950'
            }`}
          >
            <Box className="h-3 w-3" />
            {locale === 'zh' ? '装箱与计费重精算' : 'CBM & Wt Calc'}
          </span>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-zinc-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          )}
        </div>
      </button>

      {showThreeWay && (
        <Suspense fallback={null}>
          <ThreeWayReconcileDrawer
            locale={locale}
            shipment={shipment}
            billItems={billItems}
            onApplyShipmentPatch={(patch) =>
              onChange({
                ...shipment,
                ...patch,
              })
            }
          />
        </Suspense>
      )}

      {showPackingCalc && (
        <Suspense fallback={null}>
          <CargoPackingDrawer
            locale={locale}
            shipment={shipment}
            onApplyToShipment={({ volumeCbm, actualGrossWeightKg }) =>
              onChange({
                ...shipment,
                volumeCbm,
                actualGrossWeightKg,
              })
            }
          />
        </Suspense>
      )}

      {expanded && (
        <div className="space-y-2.5 border-t border-zinc-100 px-4 py-3">
          {/* Core Parameters (always visible — 1 clean uniform-height row on desktop) */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="text-xs font-medium text-zinc-500">{t.incoterm}</span>
              <select
                value={shipment.incoterm}
                onChange={(e) => update('incoterm', e.target.value as IncotermCode)}
                className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
              >
                {INCOTERMS.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="text-xs font-medium text-zinc-500">{t.role}</span>
              <select
                value={shipment.userRole}
                onChange={(e) => update('userRole', e.target.value as TradeParty)}
                className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
              >
                <option value="seller">{t.seller}</option>
                <option value="buyer">{t.buyer}</option>
              </select>
            </label>

            <div className="grid min-w-0 grid-cols-2 gap-1.5">
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">{t.transportMode}</span>
                <select
                  value={shipment.transportMode}
                  onChange={(e) => {
                    const mode = e.target.value as TransportMode
                    onChange({
                      ...shipment,
                      transportMode: mode,
                      containerSize:
                        mode === 'LCL'
                          ? 'LCL'
                          : shipment.containerSize === 'LCL'
                            ? '40HQ'
                            : shipment.containerSize,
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
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="FCL">FCL</option>
                  <option value="LCL">LCL</option>
                  <option value="AIR">AIR</option>
                  <option value="EXPRESS">{locale === 'zh' ? '快递' : 'EXP'}</option>
                  <option value="RAIL">RAIL</option>
                </select>
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">{t.containerSize}</span>
                <select
                  value={shipment.containerSize ?? '40HQ'}
                  disabled={shipment.transportMode !== 'FCL' && shipment.transportMode !== 'RAIL'}
                  onChange={(e) => update('containerSize', e.target.value as ContainerSizeMode)}
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 text-[13px] font-medium text-zinc-900 disabled:bg-zinc-50 disabled:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="20GP">20GP</option>
                  <option value="40GP">40GP</option>
                  <option value="40HQ">40HQ</option>
                  <option value="40RF">40RF</option>
                  <option value="LCL">LCL</option>
                </select>
              </label>
            </div>

            <div className="grid min-w-0 grid-cols-2 gap-1.5">
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">{t.containerCount}</span>
                <input
                  type="number"
                  min={1}
                  value={shipment.containerCount}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) =>
                    update('containerCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))
                  }
                  className="num-tabular h-8 w-full min-w-0 rounded-md border border-zinc-200 px-2 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">{t.blCount}</span>
                <input
                  type="number"
                  min={1}
                  value={shipment.blCount}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) =>
                    update('blCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))
                  }
                  className="num-tabular h-8 w-full min-w-0 rounded-md border border-zinc-200 px-2 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>
            </div>

            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span
                className="truncate text-xs font-medium text-zinc-500"
                title={`${rulesPack.portBenchmarks.sourceNote} (${rulesPack.portBenchmarks.updatedAt})`}
              >
                {t.originPort} · {rulesPack.portBenchmarks.updatedAt.slice(0, 7)}
              </span>
              <select
                value={shipment.originPortCode ?? ''}
                onChange={(e) => update('originPortCode', e.target.value || undefined)}
                className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
              >
                <option value="">{t.noPort}</option>
                {originPorts.map(([code, entry]) => (
                  <option key={code} value={code}>
                    {locale === 'zh' ? `${entry.nameZh} (${code})` : entry.nameEn}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-1.5">
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">
                  {locale === 'zh' ? '结算币种' : 'Settle'}
                </span>
                <select
                  value={shipment.settlementCurrency}
                  onChange={(e) => update('settlementCurrency', e.target.value as CurrencyCode)}
                  className="h-8 w-full min-w-0 rounded-md border border-zinc-200 bg-white px-1.5 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-xs font-medium text-zinc-500">USD FX</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={shipment.benchmarkFxRates.USD ?? ''}
                  placeholder="7.15"
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => updateFx('USD', e.target.value)}
                  className={`num-tabular h-8 w-full min-w-0 rounded-md border px-2 text-[13px] font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none ${
                    fxIssueFor('USD')
                      ? fxIssueFor('USD')?.severity === 'error'
                        ? 'border-red-400 bg-red-50/50'
                        : 'border-amber-400 bg-amber-50/40'
                      : 'border-zinc-200'
                  }`}
                />
              </label>
            </div>
          </div>

          {/* Slim utility bar: compact summary chips + ECB FX + progressive-disclosure toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100/90 pt-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
              {!showAdvanced &&
                advancedSummaryChips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-600"
                  >
                    {chip}
                  </span>
                ))}
              {fxNote && (
                <span className="text-xs text-zinc-500">
                  {locale === 'zh' ? '参考汇率：' : 'FX: '}
                  {fxNote}
                </span>
              )}
              {!fxNote && (
                <span className="hidden text-[11px] text-zinc-400 xl:inline">
                  {locale === 'zh'
                    ? '· 支持拖入 Excel/CSV/PDF 直审，Alt+1~5 切换工作台'
                    : '· Drop Excel/CSV/PDF anywhere · Alt+1–5 switch views'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={fxLoading}
                onClick={() => void handleFetchPublicFx()}
                title={
                  locale === 'zh'
                    ? '可选：从免 Key 公开接口 api.frankfurter.dev 拉取 ECB 参考汇率（不上传任何业务数据）'
                    : 'Optional: fetch free ECB reference FX rates from api.frankfurter.dev (zero data uploaded)'
                }
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 text-zinc-400 ${fxLoading ? 'animate-spin' : ''}`} />
                {locale === 'zh' ? '拉取 ECB 汇率' : 'Fetch ECB FX'}
              </button>

              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((prev) => !prev)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition ${
                  showAdvanced
                    ? 'border-zinc-950 bg-zinc-950 text-white'
                    : hasAdvancedGuardrail
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950'
                }`}
              >
                {showAdvanced
                  ? locale === 'zh'
                    ? '收起高级参数'
                    : 'Hide Advanced'
                  : locale === 'zh'
                    ? '更多参数'
                    : 'More Params'}
                {showAdvanced ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Collapsible Advanced Parameters (progressive disclosure) */}
          {showAdvanced && (
            <div className="grid grid-cols-2 gap-2.5 rounded-md border border-zinc-200/80 bg-zinc-50/50 p-3 sm:grid-cols-3 lg:grid-cols-6">
              <label className="col-span-1 flex flex-col gap-1 text-xs sm:col-span-2 lg:col-span-3">
                <span className="text-[11px] font-medium text-zinc-500">
                  {locale === 'zh' ? '业务单号 / 提单号 (B/L · AWB)' : 'Shipment Ref / B/L / AWB No.'}
                </span>
                <input
                  type="text"
                  value={shipment.shipmentRef ?? ''}
                  placeholder={locale === 'zh' ? '如：COSU639100188 / NGB-20260509' : 'e.g. COSU639100188'}
                  onChange={(e) => update('shipmentRef', e.target.value)}
                  className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="col-span-1 flex flex-col gap-1 text-xs sm:col-span-1 lg:col-span-3">
                <span className="text-[11px] font-medium text-zinc-500">
                  {locale === 'zh' ? '货代 / 船代对账方名称' : 'Forwarder / Carrier Name'}
                </span>
                <input
                  type="text"
                  value={shipment.forwarderName ?? ''}
                  placeholder={
                    locale === 'zh'
                      ? '如：中外运 / Pacific Link Freight（用于台账评分与 R14 红线匹配）'
                      : 'e.g. Pacific Link Freight (used in Scorecard & R14)'
                  }
                  onChange={(e) => update('forwarderName', e.target.value)}
                  className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-500">
                  {locale === 'zh' ? '目的港基准 (R6 进口)' : 'Dest Port (R6 Import)'}
                </span>
                <select
                  value={shipment.destinationPortCode ?? ''}
                  onChange={(e) => update('destinationPortCode', e.target.value || undefined)}
                  className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="">{locale === 'zh' ? '未指定目的港' : 'No Dest Port'}</option>
                  {destPorts.map(([code, entry]) => (
                    <option key={code} value={code}>
                      {locale === 'zh' ? `${entry.nameZh} (${code})` : entry.nameEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-500">
                  {locale === 'zh' ? '目的港航线 (R12)' : 'Dest Trade Lane (R12)'}
                </span>
                <select
                  value={shipment.destinationRegion ?? ''}
                  onChange={(e) =>
                    update(
                      'destinationRegion',
                      (e.target.value || undefined) as DestinationRegion | undefined,
                    )
                  }
                  className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="">{locale === 'zh' ? '不限航线' : 'Any Lane'}</option>
                  {DESTINATION_REGIONS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {locale === 'zh' ? r.zh : r.en}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-500">
                  {locale === 'zh' ? '开船日 ETD (协议效期)' : 'ETD Date (Contract)'}
                </span>
                <input
                  type="date"
                  value={shipment.shipmentDate ?? ''}
                  onChange={(e) => update('shipmentDate', e.target.value || undefined)}
                  className="num-tabular rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-[11px] font-medium text-zinc-500">EUR FX</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={shipment.benchmarkFxRates.EUR ?? ''}
                  placeholder="7.75"
                  onChange={(e) => updateFx('EUR', e.target.value)}
                  className={`num-tabular w-full min-w-0 rounded-md border bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none ${
                    fxIssueFor('EUR')
                      ? fxIssueFor('EUR')?.severity === 'error'
                        ? 'border-red-400 bg-red-50/50'
                        : 'border-amber-400 bg-amber-50/40'
                      : 'border-zinc-200'
                  }`}
                />
              </label>

              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="truncate text-[11px] font-medium text-zinc-500">{t.fxThreshold}</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="50"
                  value={Number(((shipment.fxMarkupThresholdBps ?? 150) / 100).toFixed(2))}
                  onChange={(e) => {
                    const pct = clampSafeNumber(Number(e.target.value), { min: 0, max: 50, fallback: 1.5 })
                    update('fxMarkupThresholdBps', Math.round(pct * 100))
                  }}
                  className="num-tabular w-full min-w-0 rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2 self-end rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50">
                <input
                  type="checkbox"
                  checked={Boolean(shipment.isNominatedForwarder)}
                  onChange={(e) => update('isNominatedForwarder', e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
                />
                <span className="truncate">{t.nominatedForwarder}</span>
              </label>
            </div>
          )}

          {shipmentGuardrails.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
              {shipmentGuardrails.map((g, idx) => {
                const band =
                  g.field === 'fx' && g.currency
                    ? getPlausibleFxBand(g.currency, shipment.settlementCurrency)
                    : null
                return (
                  <div
                    key={`ship-guard-${g.code}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          g.severity === 'error' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      {locale === 'zh' ? g.messageZh : g.messageEn}
                    </span>
                    {band && g.currency && (
                      <button
                        type="button"
                        onClick={() => updateFx(g.currency!, String(band.typical))}
                        className="cursor-pointer rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        {locale === 'zh'
                          ? `重置 ${g.currency} 为 ${band.typical}`
                          : `Reset ${g.currency} to ${band.typical}`}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* R7 LCL/AIR/EXPRESS Actual Volume & Gross Weight Verification Strip */}
          {(shipment.transportMode === 'LCL' ||
            shipment.transportMode === 'AIR' ||
            shipment.transportMode === 'EXPRESS') && (
            <div className="grid grid-cols-1 gap-3 rounded-md border border-zinc-200 bg-zinc-50/80 p-3 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-700">
                  {locale === 'zh' ? '实际体积 (CBM · R7 核查)' : 'Actual Volume (CBM)'}
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={shipment.volumeCbm ?? ''}
                  placeholder="4.20"
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    update(
                      'volumeCbm',
                      e.target.value === '' || !Number.isFinite(v) ? undefined : Math.max(0, v),
                    )
                  }}
                  className="num-tabular rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-700">
                  {locale === 'zh' ? '实际毛重 (KG)' : 'Actual Gross Wt (KG)'}
                </span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={shipment.actualGrossWeightKg ?? ''}
                  placeholder="1100"
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    update(
                      'actualGrossWeightKg',
                      e.target.value === '' || !Number.isFinite(v) ? undefined : Math.max(0, v),
                    )
                  }}
                  className="num-tabular rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-[11px] font-medium text-zinc-700">
                  {locale === 'zh' ? '计泡比 (KG / CBM)' : 'Vol. Ratio (KG/CBM)'}
                </span>
                <select
                  value={
                    shipment.volumetricRatioKgPerCbm ??
                    (shipment.transportMode === 'EXPRESS'
                      ? 200
                      : shipment.transportMode === 'AIR'
                        ? 167
                        : 1000)
                  }
                  onChange={(e) => update('volumetricRatioKgPerCbm', Number(e.target.value))}
                  className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  <option value={1000}>1:1000 ({locale === 'zh' ? '海运拼箱标准' : 'LCL Standard'})</option>
                  <option value={500}>1:500 ({locale === 'zh' ? '快船/欧美专线' : 'Fast-Boat'})</option>
                  <option value={363}>1:363 ({locale === 'zh' ? '美森海派常见' : 'Matson LCL'})</option>
                  <option value={167}>1:167 ({locale === 'zh' ? 'IATA 空运 /6000' : 'IATA Air /6000'})</option>
                  <option value={200}>1:200 ({locale === 'zh' ? '快递 /5000' : 'Express /5000'})</option>
                </select>
              </label>

              <div className="flex flex-col justify-center rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs">
                <span className="text-[11px] text-zinc-500">
                  {locale === 'zh' ? 'R7 核算标准计费量' : 'R7 Expected Chargeable'}
                </span>
                <span className="num-tabular mt-0.5 text-sm font-semibold text-zinc-950">
                  {cwMetrics
                    ? `${cwMetrics.expectedChargeableQty} ${cwMetrics.unitLabel}`
                    : locale === 'zh'
                      ? '填写体积/毛重后开启'
                      : 'Enter CBM / KG'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
