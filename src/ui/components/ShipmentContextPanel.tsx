import { useState } from 'react'
import { Box, ChevronDown, ChevronUp, RefreshCw, SlidersHorizontal } from 'lucide-react'
import {
  DEFAULT_RULES_PACK,
  type ContainerSizeMode,
  type CurrencyCode,
  type IncotermCode,
  type RulesPack,
  type TradeParty,
  type TransportMode,
} from '@/rules'
import type { DestinationRegion, ShipmentContext } from '@/domain/audit/types'
import { computeChargeableMetrics } from '@/domain/audit/rules/chargeableWeightRule'
import { fetchPublicBenchmarkFxRates } from '@/importers/fxFetcher'
import { CargoPackingDrawer } from './CargoPackingDrawer'
import { UI_TEXT, type Locale } from '../i18n'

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
  rulesPack?: RulesPack
  onChange: (next: ShipmentContext) => void
}

export function ShipmentContextPanel({
  locale,
  shipment,
  rulesPack = DEFAULT_RULES_PACK,
  onChange,
}: ShipmentContextPanelProps) {
  const [expanded, setExpanded] = useState(true)
  const [showPackingCalc, setShowPackingCalc] = useState(false)
  const [fxLoading, setFxLoading] = useState(false)
  const [fxNote, setFxNote] = useState<string | null>(null)
  const t = UI_TEXT[locale]
  const ports = Object.entries(rulesPack.portBenchmarks.ports)
  const cwMetrics = computeChargeableMetrics(shipment)

  const update = <K extends keyof ShipmentContext>(key: K, value: ShipmentContext[K]) => {
    onChange({ ...shipment, [key]: value })
  }

  const updateFx = (ccy: CurrencyCode, raw: string) => {
    const parsed = Number(raw)
    const nextRates = { ...shipment.benchmarkFxRates }
    if (raw.trim() === '' || !Number.isFinite(parsed) || parsed <= 0) {
      delete nextRates[ccy]
    } else {
      nextRates[ccy] = parsed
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
    <section className="rounded-xl border border-slate-200 bg-white shadow-2xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <SlidersHorizontal className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">{t.shipmentContextTitle}</h2>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
            {shipment.incoterm} · {shipment.userRole === 'seller' ? t.seller : t.buyer}
          </span>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
            {shipment.transportMode === 'LCL'
              ? `LCL ${shipment.volumeCbm ?? 1} CBM / ${shipment.blCount} B/L`
              : shipment.transportMode === 'AIR'
                ? `AIR ${shipment.actualGrossWeightKg ?? 0} KG / ${shipment.blCount} AWB`
                : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} B/L`}
          </span>
          {shipment.isNominatedForwarder && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
              {locale === 'zh' ? '指定货代加严模式' : 'Nominated Forwarder'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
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
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
              showPackingCalc
                ? 'border-indigo-300 bg-indigo-600 text-white'
                : 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
            }`}
          >
            <Box className="h-3 w-3" />
            {locale === 'zh' ? '装箱/计费重精算' : 'CBM & Wt Calc'}
          </span>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </div>
      </button>

      {showPackingCalc && (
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
      )}

      {expanded && (
        <div className="grid grid-cols-2 gap-3 border-t border-slate-100 px-4 py-3.5 sm:grid-cols-3 lg:grid-cols-6">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.incoterm}</span>
            <select
              value={shipment.incoterm}
              onChange={(e) => update('incoterm', e.target.value as IncotermCode)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              {INCOTERMS.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.role}</span>
            <select
              value={shipment.userRole}
              onChange={(e) => update('userRole', e.target.value as TradeParty)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="seller">{t.seller}</option>
              <option value="buyer">{t.buyer}</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.transportMode}</span>
            <select
              value={shipment.transportMode}
              onChange={(e) => {
                const mode = e.target.value as TransportMode
                onChange({
                  ...shipment,
                  transportMode: mode,
                  containerSize: mode === 'LCL' ? 'LCL' : shipment.containerSize === 'LCL' ? '40HQ' : shipment.containerSize,
                })
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="FCL">{locale === 'zh' ? 'FCL (整柜)' : 'FCL (Full Container)'}</option>
              <option value="LCL">{locale === 'zh' ? 'LCL (拼箱)' : 'LCL (Consolidation)'}</option>
              <option value="AIR">{locale === 'zh' ? 'AIR (空运)' : 'AIR (Air Freight)'}</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.containerSize}</span>
            <select
              value={shipment.containerSize ?? '40HQ'}
              disabled={shipment.transportMode !== 'FCL'}
              onChange={(e) => update('containerSize', e.target.value as ContainerSizeMode)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 focus:border-teal-600 focus:outline-none"
            >
              <option value="20GP">20GP</option>
              <option value="40HQ">40HQ / 40GP</option>
              <option value="LCL">LCL</option>
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-slate-500">{t.containerCount}</span>
              <input
                type="number"
                min={1}
                value={shipment.containerCount}
                onChange={(e) => update('containerCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
                className="num-tabular rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-slate-500">{t.blCount}</span>
              <input
                type="number"
                min={1}
                value={shipment.blCount}
                onChange={(e) => update('blCount', Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
                className="num-tabular rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.originPort}</span>
            <select
              value={shipment.originPortCode ?? ''}
              onChange={(e) => update('originPortCode', e.target.value || undefined)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="">{t.noPort}</option>
              {ports.map(([code, entry]) => (
                <option key={code} value={code}>
                  {locale === 'zh' ? `${entry.nameZh} (${code})` : entry.nameEn}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">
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
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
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
            <span className="font-medium text-slate-500">{t.settlementCurrency}</span>
            <select
              value={shipment.settlementCurrency}
              onChange={(e) => update('settlementCurrency', e.target.value as CurrencyCode)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-slate-500">USD FX</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={shipment.benchmarkFxRates.USD ?? ''}
                placeholder="7.15"
                onChange={(e) => updateFx('USD', e.target.value)}
                className="num-tabular rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-slate-500">EUR FX</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={shipment.benchmarkFxRates.EUR ?? ''}
                placeholder="7.75"
                onChange={(e) => updateFx('EUR', e.target.value)}
                className="num-tabular rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-slate-500">{t.fxThreshold}</span>
            <input
              type="number"
              step="0.1"
              min="0"
              value={((shipment.fxMarkupThresholdBps ?? 150) / 100).toFixed(1)}
              onChange={(e) => {
                const pct = Number(e.target.value)
                update('fxMarkupThresholdBps', Number.isFinite(pct) && pct >= 0 ? Math.round(pct * 100) : 150)
              }}
              className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </label>

          <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 self-end">
            <label className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
              <input
                type="checkbox"
                checked={Boolean(shipment.isNominatedForwarder)}
                onChange={(e) => update('isNominatedForwarder', e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
              />
              <span>{t.nominatedForwarder}</span>
            </label>

            <button
              type="button"
              disabled={fxLoading}
              onClick={() => void handleFetchPublicFx()}
              title={
                locale === 'zh'
                  ? '可选：从免 Key 公开接口 api.frankfurter.dev 拉取 ECB 参考汇率（不上传任何业务数据）'
                  : 'Optional: fetch free ECB reference FX rates from api.frankfurter.dev (zero data uploaded)'
              }
              className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${fxLoading ? 'animate-spin' : ''}`} />
              {locale === 'zh' ? '拉取 ECB 汇率' : 'Fetch ECB FX'}
            </button>
          </div>
          {fxNote && (
            <p className="col-span-2 text-[11px] text-teal-700 sm:col-span-3 lg:col-span-6">
              {locale === 'zh' ? '参考汇率状态：' : 'FX status: '}
              {fxNote}
            </p>
          )}

          {/* R7 LCL/AIR Actual Volume & Gross Weight Verification Strip */}
          {(shipment.transportMode === 'LCL' || shipment.transportMode === 'AIR') && (
            <div className="col-span-2 grid grid-cols-1 gap-3 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 sm:col-span-3 sm:grid-cols-4 lg:col-span-6">
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-indigo-900">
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
                    update('volumeCbm', e.target.value === '' || !Number.isFinite(v) ? undefined : Math.max(0, v))
                  }}
                  className="num-tabular rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-indigo-900">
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
                  className="num-tabular rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-indigo-900">
                  {locale === 'zh' ? '计泡比 (KG / CBM)' : 'Vol. Ratio (KG/CBM)'}
                </span>
                <select
                  value={shipment.volumetricRatioKgPerCbm ?? (shipment.transportMode === 'AIR' ? 167 : 1000)}
                  onChange={(e) => update('volumetricRatioKgPerCbm', Number(e.target.value))}
                  className="rounded-md border border-indigo-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                >
                  <option value={1000}>1:1000 ({locale === 'zh' ? '海运拼箱标准' : 'LCL Standard'})</option>
                  <option value={500}>1:500 ({locale === 'zh' ? '快船/欧美专线' : 'Fast-Boat'})</option>
                  <option value={363}>1:363 ({locale === 'zh' ? '美森海派常见' : 'Matson LCL'})</option>
                  <option value={167}>1:167 ({locale === 'zh' ? 'IATA 空运 /6000' : 'IATA Air /6000'})</option>
                  <option value={200}>1:200 ({locale === 'zh' ? '快递 /5000' : 'Express /5000'})</option>
                </select>
              </label>

              <div className="flex flex-col justify-center rounded-md bg-white/80 px-3 py-1.5 text-xs">
                <span className="text-[11px] text-slate-500">
                  {locale === 'zh' ? 'R7 核算标准计费量' : 'R7 Expected Chargeable'}
                </span>
                <span className="num-tabular mt-0.5 text-sm font-bold text-indigo-900">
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
