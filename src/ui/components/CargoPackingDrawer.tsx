import { useMemo, useState } from 'react'
import { ArrowDownToLine, Box, Plus, Trash2 } from 'lucide-react'
import {
  computeCargoPackingMetrics,
  type CargoPackingLine,
} from '@/domain/primitives/cargoMetrics'
import type { ShipmentContext } from '@/domain/audit/types'
import type { Locale } from '../i18n'

interface CargoPackingDrawerProps {
  locale: Locale
  shipment: ShipmentContext
  onApplyToShipment: (patch: { volumeCbm: number; actualGrossWeightKg: number }) => void
}

const DEFAULT_LINES: CargoPackingLine[] = [
  {
    id: 'pkg-1',
    label: '标准外箱 A',
    lengthCm: 60,
    widthCm: 40,
    heightCm: 45,
    unitWeightKg: 8.5,
    quantity: 20,
  },
]

export function CargoPackingDrawer({
  locale,
  shipment,
  onApplyToShipment,
}: CargoPackingDrawerProps) {
  const [lines, setLines] = useState<CargoPackingLine[]>(DEFAULT_LINES)
  const [applied, setApplied] = useState(false)

  const lclRatio =
    shipment.transportMode === 'LCL' && shipment.volumetricRatioKgPerCbm
      ? shipment.volumetricRatioKgPerCbm
      : 1000

  const metrics = useMemo(
    () => computeCargoPackingMetrics(lines, { lclRatioKgPerCbm: lclRatio }),
    [lines, lclRatio],
  )

  const updateLine = (id: string, patch: Partial<CargoPackingLine>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  }

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        id: `pkg-${Date.now()}`,
        label: locale === 'zh' ? `箱规 ${prev.length + 1}` : `Carton ${prev.length + 1}`,
        lengthCm: 50,
        widthCm: 40,
        heightCm: 40,
        unitWeightKg: 10,
        quantity: 10,
      },
    ])
  }

  const handleApply = () => {
    onApplyToShipment({
      volumeCbm: metrics.totalVolumeCbm,
      actualGrossWeightKg: metrics.totalGrossWeightKg,
    })
    setApplied(true)
    setTimeout(() => setApplied(false), 1800)
  }

  return (
    <div className="border-t border-indigo-100 bg-indigo-50/30 px-4 py-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Box className="h-4 w-4 text-indigo-600" />
          <span className="font-bold text-indigo-950">
            {locale === 'zh'
              ? '装箱清单 CBM / 泡重 / 装柜精算器（反查货代虚报体积与 ÷5000 套路）'
              : 'Carton Packing, CBM, IATA/Express Chargeable Weight & Container Fit Calculator'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addLine}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50"
          >
            <Plus className="h-3 w-3" />
            {locale === 'zh' ? '添加箱规' : 'Add Spec'}
          </button>
          <button
            type="button"
            disabled={metrics.totalPieces === 0}
            onClick={handleApply}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <ArrowDownToLine className="h-3 w-3" />
            {applied
              ? locale === 'zh'
                ? '已回填并触发 R7/R11 核查！'
                : 'Applied to Shipment!'
              : locale === 'zh'
                ? '回填体积/毛重到发运参数'
                : 'Apply CBM & Weight'}
          </button>
        </div>
      </div>

      {/* Editable Packing Specs */}
      <div className="mt-2.5 overflow-x-auto rounded-lg border border-indigo-100 bg-white">
        <table className="w-full min-w-[620px] border-collapse text-left text-xs">
          <thead className="bg-slate-50 text-[10px] font-semibold text-slate-500">
            <tr>
              <th className="px-2.5 py-1.5">{locale === 'zh' ? '箱规 / 品名' : 'Carton / Pallet'}</th>
              <th className="w-20 px-1.5 py-1.5 text-right">{locale === 'zh' ? '长 (cm)' : 'L (cm)'}</th>
              <th className="w-20 px-1.5 py-1.5 text-right">{locale === 'zh' ? '宽 (cm)' : 'W (cm)'}</th>
              <th className="w-20 px-1.5 py-1.5 text-right">{locale === 'zh' ? '高 (cm)' : 'H (cm)'}</th>
              <th className="w-24 px-1.5 py-1.5 text-right">{locale === 'zh' ? '单箱重 (kg)' : 'Wt/Unit (kg)'}</th>
              <th className="w-20 px-1.5 py-1.5 text-right">{locale === 'zh' ? '件/箱数' : 'Qty'}</th>
              <th className="w-24 px-2 py-1.5 text-right">{locale === 'zh' ? '小计 CBM' : 'Sub CBM'}</th>
              <th className="w-8 px-1 py-1.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((line) => {
              const subCbm = ((line.lengthCm * line.widthCm * line.heightCm) / 1_000_000) * line.quantity
              return (
                <tr key={line.id}>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      value={line.label}
                      onChange={(e) => updateLine(line.id, { label: e.target.value })}
                      className="w-full rounded border border-slate-200 px-2 py-0.5 text-xs text-slate-800"
                    />
                  </td>
                  {(['lengthCm', 'widthCm', 'heightCm', 'unitWeightKg', 'quantity'] as const).map(
                    (field) => (
                      <td key={field} className="px-1.5 py-1.5">
                        <input
                          type="number"
                          min={0}
                          step={field === 'quantity' ? '1' : '0.1'}
                          value={line[field]}
                          onChange={(e) =>
                            updateLine(line.id, {
                              [field]: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="num-tabular w-full rounded border border-slate-200 px-1.5 py-0.5 text-right text-xs font-medium text-slate-900"
                        />
                      </td>
                    ),
                  )}
                  <td className="num-tabular px-2 py-1.5 text-right font-semibold text-slate-700">
                    {subCbm.toFixed(3)}
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                      aria-label="Delete packing row"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Live Output Metrics Strip */}
      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <p className="text-[10px] text-slate-500">
            {locale === 'zh' ? '实测总体积 / 总毛重' : 'Total CBM / Gross Wt'}
          </p>
          <p className="num-tabular mt-0.5 font-bold text-slate-900">
            {metrics.totalVolumeCbm} CBM · {metrics.totalGrossWeightKg} KG
          </p>
          <p className="text-[10px] text-slate-400">
            {metrics.totalPieces} {locale === 'zh' ? '箱/件' : 'pcs'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <p className="text-[10px] text-slate-500">
            {locale === 'zh' ? `海运拼箱标准计费 (1:${lclRatio})` : `LCL W/M Chargeable (1:${lclRatio})`}
          </p>
          <p className="num-tabular mt-0.5 font-bold text-teal-800">
            {metrics.lclChargeableRt} RT / CBM
          </p>
          <p className="text-[10px] text-slate-400">
            {metrics.isVolumetricCargo
              ? locale === 'zh'
                ? '泡货（按体积计费为主）'
                : 'Volumetric cargo'
              : locale === 'zh'
                ? '重货（注意按重量计费）'
                : 'Dense / weight cargo'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <p className="text-[10px] text-slate-500">
            {locale === 'zh' ? '空运 IATA (÷6000) vs 快递 (÷5000)' : 'Air IATA (÷6000) vs Express (÷5000)'}
          </p>
          <p className="num-tabular mt-0.5 font-bold text-indigo-900">
            {metrics.airChargeableIataKg} KG{' '}
            <span className="text-[11px] font-normal text-slate-400">
              / {metrics.airChargeableExpressKg} KG
            </span>
          </p>
          {metrics.expressDivisorExtraKg > 0 ? (
            <p className="num-tabular text-[10px] font-bold text-amber-700">
              {locale === 'zh'
                ? `警惕偷用 ÷5000 多算 +${metrics.expressDivisorExtraKg} KG`
                : `÷5000 adds +${metrics.expressDivisorExtraKg} KG`}
            </p>
          ) : (
            <p className="text-[10px] text-emerald-700">
              {locale === 'zh' ? '按实重计费，不受计泡系数影响' : 'Actual weight governs'}
            </p>
          )}
        </div>

        <div
          className={`rounded-lg border px-3 py-2 ${
            metrics.containerFit.lclToFclTip
              ? 'border-amber-200 bg-amber-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <p className="text-[10px] font-semibold text-slate-500">
            {locale === 'zh' ? '智能装柜与整/拼切换建议' : 'Container Fit Advisor'}
          </p>
          <p className="mt-0.5 text-[11px] font-semibold leading-snug text-slate-800">
            {locale === 'zh' ? metrics.containerFit.adviceZh : metrics.containerFit.adviceEn}
          </p>
        </div>
      </div>
    </div>
  )
}
