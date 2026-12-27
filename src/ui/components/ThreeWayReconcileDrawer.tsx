import { useMemo, useRef, useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  Info,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import {
  buildThreeWayMemoText,
  reconcileThreeWayDocuments,
  type PackingListSummary,
} from '@/domain/audit/threeWayReconciler'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  buildSamplePackingListXlsxBlob,
  parseLocalPackingListFile,
} from '@/importers/packingListParser'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../i18n'

interface ThreeWayReconcileDrawerProps {
  locale: Locale
  shipment: ShipmentContext
  billItems: BillLineItem[]
  onApplyShipmentPatch: (patch: Partial<ShipmentContext>) => void
}

function buildDemoPackingListForContext(shipment: ShipmentContext): PackingListSummary {
  if (shipment.transportMode === 'LCL') {
    const baseCbm = Math.max(1, Number(((shipment.volumeCbm ?? 5) * 0.85).toFixed(2)))
    return {
      sourceFileName: `Demo-PackingList-${shipment.shipmentRef || 'LCL'}.xlsx`,
      invoiceOrBlRef: shipment.shipmentRef,
      incoterm: shipment.incoterm,
      totalCartons: 68,
      totalGrossWeightKg: Math.round((shipment.actualGrossWeightKg ?? 1200) * 0.9),
      totalVolumeCbm: baseCbm,
      cargoValueMajor: 86000,
      cargoCurrency: 'USD',
      containerNos: [],
      lineCount: 4,
    }
  }
  if (shipment.transportMode === 'AIR' || shipment.transportMode === 'EXPRESS') {
    const baseKg = Math.max(10, Math.round((shipment.actualGrossWeightKg ?? 300) * 0.85))
    return {
      sourceFileName: `Demo-PackingList-${shipment.shipmentRef || 'AIR'}.xlsx`,
      invoiceOrBlRef: shipment.shipmentRef,
      incoterm: shipment.incoterm,
      totalCartons: 28,
      totalGrossWeightKg: baseKg,
      totalVolumeCbm: Number(((shipment.volumeCbm ?? 1.8) * 0.88).toFixed(2)),
      cargoValueMajor: 54000,
      cargoCurrency: 'USD',
      containerNos: [],
      lineCount: 3,
    }
  }
  // FCL / RAIL: intentionally show 1 fewer container than billed if >=2 containers to showcase 3-way catch
  const plCount = Math.max(1, shipment.containerCount > 1 ? shipment.containerCount - 1 : 1)
  const sampleCntrs = ['MSCU1234565', 'TCLU7654326', 'CMAU8812341'].slice(0, plCount)
  return {
    sourceFileName: `Demo-PackingList-${shipment.shipmentRef || 'FCL'}.xlsx`,
    invoiceOrBlRef: shipment.shipmentRef,
    incoterm: shipment.incoterm,
    totalCartons: plCount * 280,
    totalGrossWeightKg: plCount * 12100,
    totalVolumeCbm: Number((plCount * 57.3).toFixed(1)),
    cargoValueMajor: plCount * 170000,
    cargoCurrency: 'USD',
    containerNos: sampleCntrs,
    containerCount: plCount,
    lineCount: plCount,
  }
}

export function ThreeWayReconcileDrawer({
  locale,
  shipment,
  billItems,
  onApplyShipmentPatch,
}: ThreeWayReconcileDrawerProps) {
  const isZh = locale === 'zh'
  const fileRef = useRef<HTMLInputElement>(null)
  const [packingList, setPackingList] = useState<PackingListSummary | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [applied, setApplied] = useState(false)
  const [copied, setCopied] = useState(false)

  const report = useMemo(() => {
    if (!packingList) return null
    return reconcileThreeWayDocuments({ packingList, shipment, billItems })
  }, [packingList, shipment, billItems])

  const handleUploadFile = async (file: File) => {
    setErrorMsg(null)
    try {
      const parsed = await parseLocalPackingListFile(file)
      setPackingList(parsed)
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : isZh
            ? '装箱单解析失败，请使用 .xlsx 或 .csv 文件。'
            : 'Failed to parse Packing List (.xlsx or .csv required).',
      )
    }
  }

  const handleDownloadSample = async () => {
    const blob = await buildSamplePackingListXlsxBlob()
    triggerLocalDownload(blob, 'freightlint-sample-packing-list.xlsx')
  }

  const handleApplyPatch = () => {
    if (!report) return
    onApplyShipmentPatch(report.suggestedShipmentPatch)
    setApplied(true)
    setTimeout(() => setApplied(false), 1800)
  }

  const handleCopyMemo = async () => {
    if (!report) return
    const text = buildThreeWayMemoText(report, shipment, locale)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard unavailable
    }
  }

  const hasSuggestedPatch = Boolean(
    report && Object.keys(report.suggestedShipmentPatch).length > 0,
  )

  return (
    <div
      className="border-t border-zinc-200 bg-zinc-50/80 px-4 py-3.5 text-xs"
      aria-label="Three-Way Document Reconciliation"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-zinc-600" />
          <span className="font-semibold text-zinc-950">
            {isZh
              ? '三单对碰：商业发票 / 装箱单 vs 货代账单（纯本地解析）'
              : 'Three-Way Match: Packing List / Commercial Invoice vs. Freight Bill'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,.tsv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleUploadFile(f)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => void handleDownloadSample()}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
          >
            <Download className="h-3 w-3 text-zinc-400" />
            {isZh ? '下载装箱单模板' : 'Sample .xlsx'}
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null)
              setPackingList(buildDemoPackingListForContext(shipment))
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-900 hover:bg-zinc-100"
          >
            {isZh ? '加载示例装箱单' : 'Load Demo PL'}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1 rounded bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800"
          >
            <Upload className="h-3 w-3" />
            {isZh ? '导入装箱单 (.xlsx/.csv)' : 'Import Packing List'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <p className="mt-2 rounded border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-800">
          {errorMsg}
        </p>
      )}

      {!report ? (
        <p className="mt-2 text-[11px] text-zinc-500">
          {isZh
            ? '导入供应商 Excel/CSV 装箱单后，系统自动抽取总件数、实测毛重 (KG)、总体积 (CBM)、集装箱号与贸易术语，交叉比对货代账单，抓出幽灵箱号串单、多计柜量与虚报方数/重量。'
            : 'Upload a supplier .xlsx/.csv Packing List to cross-check cartons, gross weight, CBM, container numbers & Incoterm against the forwarder Debit Note.'}
        </p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {/* Extracted Packing List Metrics Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
              <span className="font-mono font-semibold text-zinc-900">
                {report.packingList.sourceFileName}
              </span>
              <span className="num-tabular text-zinc-600">
                {isZh ? '件数：' : 'Ctns: '}
                <strong className="text-zinc-900">{report.packingList.totalCartons ?? '—'}</strong>
              </span>
              <span className="num-tabular text-zinc-600">
                {isZh ? '毛重：' : 'G.W.: '}
                <strong className="text-zinc-900">
                  {report.packingList.totalGrossWeightKg !== undefined
                    ? `${report.packingList.totalGrossWeightKg} KG`
                    : '—'}
                </strong>
              </span>
              <span className="num-tabular text-zinc-600">
                {isZh ? '体积：' : 'Vol: '}
                <strong className="text-zinc-900">
                  {report.packingList.totalVolumeCbm !== undefined
                    ? `${report.packingList.totalVolumeCbm} CBM`
                    : '—'}
                </strong>
              </span>
              {report.packingList.containerNos.length > 0 && (
                <span className="font-mono text-zinc-600">
                  {isZh ? '箱号：' : 'Cntrs: '}
                  <strong className="text-zinc-900">
                    {report.packingList.containerNos.join(', ')}
                  </strong>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasSuggestedPatch && (
                <button
                  type="button"
                  onClick={handleApplyPatch}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-900 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800"
                >
                  {applied ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <ArrowDownToLine className="h-3 w-3" />
                  )}
                  {applied
                    ? isZh
                      ? '已回填至发运参数'
                      : 'Synced to Context'
                    : isZh
                      ? '一键回填参数触发重算'
                      : 'Sync to Shipment'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopyMemo()}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                {copied
                  ? isZh
                    ? '已复制核对说明'
                    : 'Copied Memo'
                  : isZh
                    ? '复制三单核对说明'
                    : 'Copy Memo'}
              </button>
            </div>
          </div>

          {/* Reconciliation Results */}
          {report.discrepancies.length === 0 ? (
            <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                {isZh
                  ? '三单核对通过：装箱单实装体积、毛重、柜量与箱号均与货代账单一致。'
                  : 'Three-Way Match Clean: Packing List CBM, weight, container count & numbers match the bill.'}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-800">
                <ShieldCheck className="h-3 w-3" />
                SHA-256: {report.evidenceStamp.shortCode}
              </span>
            </div>
          ) : (
            <div className="space-y-1.5">
              {report.discrepancies.map((d) => {
                const isErr = d.severity === 'error'
                const isWarn = d.severity === 'warning'
                return (
                  <div
                    key={d.id}
                    className={`rounded-md border px-3 py-2 text-[11px] ${
                      isErr
                        ? 'border-red-200 bg-red-50/70 text-red-950'
                        : isWarn
                          ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                          : 'border-zinc-200 bg-white text-zinc-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        {isErr ? (
                          <AlertOctagon className="h-3.5 w-3.5 text-red-700" />
                        ) : isWarn ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                        ) : (
                          <Info className="h-3.5 w-3.5 text-zinc-500" />
                        )}
                        {isZh ? d.titleZh : d.titleEn}
                      </span>
                      <span className="num-tabular font-mono text-[10px]">
                        {isZh ? '装箱单 ' : 'PL '}
                        <strong>{d.packingListValue}</strong> vs {isZh ? '账单 ' : 'Bill '}
                        <strong>{d.invoiceValue}</strong>
                      </span>
                    </div>
                    <p className="mt-1 opacity-90">{isZh ? d.detailZh : d.detailEn}</p>
                  </div>
                )
              })}
              <div className="flex justify-end text-[10px] text-zinc-400">
                <span className="inline-flex items-center gap-1 font-mono">
                  <ShieldCheck className="h-3 w-3" />
                  SHA-256: {report.evidenceStamp.shortCode}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
