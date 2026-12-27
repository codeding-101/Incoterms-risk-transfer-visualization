import { useMemo, useState } from 'react'
import { Download, Layers, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import {
  allocateFreightAcrossSkus,
  DEFAULT_DEMO_SKUS,
  serializeSkuAllocationToCsv,
  type SkuAllocationBasis,
  type SkuCostInput,
} from '@/domain/accounting/skuFreightAllocator'
import type { AuditReport, ShipmentContext } from '@/domain/audit/types'
import { formatMoney } from '@/domain/primitives/money'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../i18n'

interface SkuAllocationPanelProps {
  locale: Locale
  report: AuditReport
  shipment?: ShipmentContext
}

const BASIS_LABELS: Record<SkuAllocationBasis, { zh: string; en: string }> = {
  by_cbm: { zh: '按体积 CBM', en: 'By Volume (CBM)' },
  by_weight: { zh: '按毛重 KG', en: 'By Weight (KG)' },
  by_value: { zh: '按货值 Value', en: 'By FOB Value' },
  by_hybrid_chargeable: { zh: '按计费重混合', en: 'Hybrid Chargeable' },
}

export function SkuAllocationPanel({ locale, report, shipment }: SkuAllocationPanelProps) {
  const isZh = locale === 'zh'
  const ccy = report.settlementCurrency
  const mode = shipment?.transportMode ?? 'FCL'
  const [basis, setBasis] = useState<SkuAllocationBasis>('by_hybrid_chargeable')
  const [skus, setSkus] = useState<SkuCostInput[]>(() =>
    DEFAULT_DEMO_SKUS.map((s) => ({ ...s })),
  )

  const alloc = useMemo(
    () =>
      allocateFreightAcrossSkus({
        skus,
        basis,
        transportMode: mode,
        currency: ccy,
        shipmentRef: shipment?.shipmentRef,
        totalBilledMinor: report.totalBilledMinor,
        totalAuditedPayableMinor: report.auditedPayableMinor,
      }),
    [
      skus,
      basis,
      mode,
      ccy,
      shipment?.shipmentRef,
      report.totalBilledMinor,
      report.auditedPayableMinor,
    ],
  )

  const updateSku = (id: string, patch: Partial<SkuCostInput>) => {
    setSkus((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  const addSku = () => {
    const nextNum = skus.length + 1
    setSkus((prev) => [
      ...prev,
      {
        id: `sku-${Date.now()}-${nextNum}`,
        skuCode: `SKU-00${nextNum}`,
        description: isZh ? `新增商品 #${nextNum}` : `New Item #${nextNum}`,
        units: 100,
        volumeCbm: 5,
        grossWeightKg: 800,
        fobValueMajor: 50000,
      },
    ])
  }

  const removeSku = (id: string) => {
    setSkus((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== id) : prev))
  }

  const resetDemo = () => {
    setSkus(DEFAULT_DEMO_SKUS.map((s) => ({ ...s })))
  }

  const handleExportCsv = () => {
    const csv = serializeSkuAllocationToCsv(alloc, locale)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const refSlug = (shipment?.shipmentRef || 'shipment').replace(/[^a-zA-Z0-9_-]/g, '_')
    triggerLocalDownload(blob, `freightlint-sku-allocation-${refSlug}-${basis}.csv`)
  }

  return (
    <div className="space-y-3 text-xs">
      {/* Header & Basis Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-100 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
            <Layers className="h-3.5 w-3.5 text-zinc-500" />
            {isZh
              ? '多 SKU 落地运费精确分摊（IAS 2 / CAS 1 最大余额无尾差算法）'
              : 'Multi-SKU Landed Freight Allocation (IAS 2 / Hamilton Zero-Drift)'}
          </span>
          {alloc.isZeroDriftBalanced && (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
              {isZh ? '零尾差平衡 ✓' : 'Zero-Drift Balanced ✓'}
            </span>
          )}
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400">
            <ShieldCheck className="h-3 w-3" />
            {alloc.evidenceStamp.shortCode}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5">
            {(Object.keys(BASIS_LABELS) as SkuAllocationBasis[]).map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBasis(b)}
                className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition ${
                  basis === b
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950'
                }`}
              >
                {isZh ? BASIS_LABELS[b].zh : BASIS_LABELS[b].en}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={addSku}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
          >
            <Plus className="h-3 w-3" />
            {isZh ? '加一行' : 'Add SKU'}
          </button>

          <button
            type="button"
            onClick={resetDemo}
            title={isZh ? '重置为 3-SKU 示例' : 'Reset 3-SKU demo'}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-50"
          >
            <RotateCcw className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800"
          >
            <Download className="h-3 w-3" />
            {isZh ? '导出 SKU 分摊 CSV' : 'Export SKU CSV'}
          </button>
        </div>
      </div>

      {/* Editable Multi-SKU Ledger Table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] border-collapse text-[11px]">
          <thead>
            <tr className="border-b border-zinc-200 bg-zinc-50/80 text-left text-[10px] font-semibold uppercase text-zinc-500">
              <th className="px-2 py-1.5">{isZh ? 'SKU 编码 / 品名' : 'SKU / Description'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '件数' : 'Units'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '体积 (CBM)' : 'CBM'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '毛重 (KG)' : 'Gross KG'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? `FOB 货值 (${ccy})` : `FOB (${ccy})`}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '占比' : 'Share'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '审定分摊运费' : 'Audited Freight'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '核减省下' : 'Saved'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '单件运费' : 'Frt / Unit'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '单件落地价' : 'Landed / Unit'}</th>
              <th className="px-2 py-1.5 text-right">{isZh ? '运费/货值' : 'Frt %'}</th>
              <th className="w-7 px-1 py-1.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {alloc.rows.map((row, idx) => {
              const raw = skus[idx]!
              return (
                <tr key={row.id} className="hover:bg-zinc-50/60">
                  <td className="px-2 py-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={raw.skuCode}
                        onChange={(e) => updateSku(raw.id, { skuCode: e.target.value })}
                        className="w-28 rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={raw.description}
                        onChange={(e) => updateSku(raw.id, { description: e.target.value })}
                        className="w-40 rounded border border-transparent px-1 py-0.5 text-[11px] text-zinc-600 hover:border-zinc-200 focus:border-zinc-900 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      type="number"
                      min={1}
                      value={raw.units}
                      onChange={(e) => updateSku(raw.id, { units: Number(e.target.value) || 0 })}
                      className="num-tabular w-16 rounded border border-zinc-200 px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={raw.volumeCbm}
                      onChange={(e) =>
                        updateSku(raw.id, { volumeCbm: Number(e.target.value) || 0 })
                      }
                      className="num-tabular w-16 rounded border border-zinc-200 px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      type="number"
                      min={0}
                      step="50"
                      value={raw.grossWeightKg}
                      onChange={(e) =>
                        updateSku(raw.id, { grossWeightKg: Number(e.target.value) || 0 })
                      }
                      className="num-tabular w-20 rounded border border-zinc-200 px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      type="number"
                      min={0}
                      step="1000"
                      value={raw.fobValueMajor}
                      onChange={(e) =>
                        updateSku(raw.id, { fobValueMajor: Number(e.target.value) || 0 })
                      }
                      className="num-tabular w-24 rounded border border-zinc-200 px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-600">
                    {(row.shareBps / 100).toFixed(2)}%
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono font-semibold text-zinc-950">
                    {formatMoney(row.allocatedAuditedFreightMinor, ccy)}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-emerald-700">
                    {row.allocatedAuditSavingMinor > 0
                      ? `−${formatMoney(row.allocatedAuditSavingMinor, ccy)}`
                      : '—'}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-900">
                    {row.auditedFreightPerUnitMinor !== null
                      ? formatMoney(row.auditedFreightPerUnitMinor, ccy)
                      : '—'}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono font-semibold text-zinc-950">
                    {row.landedUnitCostMinor !== null
                      ? formatMoney(row.landedUnitCostMinor, ccy)
                      : '—'}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-600">
                    {row.freightToValuePct !== null ? `${row.freightToValuePct.toFixed(2)}%` : '—'}
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => removeSku(raw.id)}
                      disabled={skus.length <= 1}
                      aria-label="Remove SKU"
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              )
            })}
            <tr className="border-t border-zinc-300 bg-zinc-50 font-semibold">
              <td colSpan={5} className="px-2 py-1.5 text-zinc-700">
                {isZh
                  ? `合计（${alloc.rows.length} 个 SKU · 与审定应付分文不差）`
                  : `Total (${alloc.rows.length} SKUs · Exact Zero-Drift Sum)`}
              </td>
              <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-700">
                100.00%
              </td>
              <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-950">
                {formatMoney(alloc.sumAllocatedAuditedMinor, ccy)}
              </td>
              <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-emerald-700">
                {alloc.totalSavingsMinor > 0
                  ? `−${formatMoney(alloc.totalSavingsMinor, ccy)}`
                  : '—'}
              </td>
              <td colSpan={4} className="px-2 py-1.5 text-right text-[10px] font-normal text-zinc-500">
                {isZh
                  ? `运输形态 ${mode} 计泡系数已联动`
                  : `Synced to ${mode} volumetric factor`}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Cross-Basis Sensitivity Strip */}
      <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
        {alloc.basisSpread.map((item) => {
          const active = item.basis === basis
          return (
            <button
              key={item.basis}
              type="button"
              onClick={() => setBasis(item.basis)}
              className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-left transition ${
                active
                  ? 'border-zinc-900 bg-zinc-900 text-white'
                  : 'border-zinc-200 bg-zinc-50/70 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100'
              }`}
            >
              <p
                className={`text-[10px] font-medium ${active ? 'text-zinc-300' : 'text-zinc-500'}`}
              >
                {isZh ? BASIS_LABELS[item.basis].zh : BASIS_LABELS[item.basis].en}
              </p>
              <p className="num-tabular mt-0.5 font-mono text-[11px] font-semibold">
                {item.topSkuCode} · {item.topSkuSharePct.toFixed(1)}%
              </p>
              <p className={`num-tabular text-[10px] ${active ? 'text-zinc-300' : 'text-zinc-500'}`}>
                {isZh ? '最高单件运费 ' : 'Peak/unit '}
                {formatMoney(item.maxUnitFreightMinor, ccy)}
              </p>
            </button>
          )
        })}
      </div>
    </div>
  )
}
