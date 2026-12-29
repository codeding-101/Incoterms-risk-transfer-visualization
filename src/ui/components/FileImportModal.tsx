import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import type { BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import {
  applyColumnMapping,
  detectColumnMapping,
} from '@/importers/columnMapper'
import { mergeMappedSheets } from '@/importers/batchSheetMerger'
import {
  extractDebitNoteMetadata,
  type ExtractedDebitNoteMetadata,
} from '@/importers/debitNoteMetadata'
import { FileImportError, parseFreightFile } from '@/importers/fileImporter'
import {
  buildSampleCsvBlob,
  buildSampleDualCurrencyXlsxBlob,
  buildSampleXlsxBlob,
  SAMPLE_DEBIT_NOTE_ROWS,
  SAMPLE_DUAL_CURRENCY_ROWS,
  triggerLocalDownload,
} from '@/importers/sampleFiles'
import type {
  ColumnMapping,
  ColumnRole,
  ParsedSheet,
  SavedMappingPreset,
} from '@/importers/tabularTypes'
import {
  deleteMappingPreset,
  findMatchingPreset,
  loadMappingPresets,
  saveMappingPreset,
} from '@/storage/mappingPresets'
import type { Locale } from '../i18n'

interface FileImportModalProps {
  locale: Locale
  target: 'bill' | 'quote' | 'soa'
  shipment: ShipmentContext
  rulesPack?: RulesPack
  initialFile?: File | null
  onApply: (
    billItems: BillLineItem[],
    quoteItems: QuoteBaselineItem[],
    mode: 'replace' | 'append',
    detectedMetadata?: ExtractedDebitNoteMetadata,
  ) => void
  onClose: () => void
}

const COLUMN_ROLES: ColumnRole[] = [
  'ignore',
  'blNo',
  'rawName',
  'currency',
  'unitPrice',
  'quantity',
  'unit',
  'billedAmount',
  'usdAmount',
  'cnyAmount',
  'eurAmount',
  'billedFxRate',
  'billedSettlementAmount',
  'containerNo',
]

const ROLE_LABELS: Record<Locale, Record<ColumnRole, string>> = {
  zh: {
    ignore: '忽略此列',
    blNo: '提单号 / 单号 (月结SOA)',
    rawName: '费用项目 (必填)',
    currency: '币种',
    unitPrice: '单价',
    quantity: '数量',
    unit: '计费单位',
    billedAmount: '原币金额',
    usdAmount: 'USD 金额 (美金列)',
    cnyAmount: 'RMB / CNY 金额 (人民币列)',
    eurAmount: 'EUR 金额 (欧元列)',
    billedFxRate: '账单汇率',
    billedSettlementAmount: '折合本币金额',
    containerNo: '柜号 / 箱号',
  },
  en: {
    ignore: 'Ignore',
    blNo: 'B/L / Ref No. (SOA)',
    rawName: 'Charge Name *',
    currency: 'Currency',
    unitPrice: 'Unit Price',
    quantity: 'Quantity',
    unit: 'Billing Unit',
    billedAmount: 'Billed Amount',
    usdAmount: 'USD Amount Column',
    cnyAmount: 'CNY / RMB Amount Column',
    eurAmount: 'EUR Amount Column',
    billedFxRate: 'Billed FX',
    billedSettlementAmount: 'Settlement Amt',
    containerNo: 'Container No.',
  },
}

export function FileImportModal({
  locale,
  target,
  shipment,
  rulesPack = DEFAULT_RULES_PACK,
  initialFile,
  onApply,
  onClose,
}: FileImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [sheets, setSheets] = useState<ParsedSheet[]>([])
  const [sheetFallbackBlLabels, setSheetFallbackBlLabels] = useState<string[]>([])
  const [activeSheetIdx, setActiveSheetIdx] = useState(0)
  const [selectedSheetIndices, setSelectedSheetIndices] = useState<Set<number>>(() => new Set([0]))
  const [mapping, setMapping] = useState<ColumnMapping>({ headerRowIndex: 0, columns: {} })
  const [applyDetectedMeta, setApplyDetectedMeta] = useState(true)

  const [presets, setPresets] = useState<SavedMappingPreset[]>(() => loadMappingPresets())
  const [presetName, setPresetName] = useState('')
  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [autoMatchedPresetNote, setAutoMatchedPresetNote] = useState<string | null>(null)

  const activeSheet = sheets[activeSheetIdx]

  useEffect(() => {
    if (activeSheet) {
      const autoHit = findMatchingPreset(activeSheet, presets)
      if (autoHit) {
        setMapping({
          headerRowIndex: autoHit.matchedHeaderRowIndex,
          columns: { ...autoHit.preset.mapping.columns },
        })
        setSelectedPresetId(autoHit.preset.id)
        setAutoMatchedPresetNote(
          `${autoHit.preset.name} (${Math.round(autoHit.score * 100)}%)`,
        )
      } else {
        setMapping(detectColumnMapping(activeSheet))
        setSelectedPresetId('')
        setAutoMatchedPresetNote(null)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSheet])

  const maxColCount = useMemo(() => {
    if (!activeSheet) return 0
    return activeSheet.rows.reduce((max, row) => Math.max(max, row.length), 0)
  }, [activeSheet])

  const isMultiSheetMerge = sheets.length > 1 && selectedSheetIndices.size > 1

  const mappedResult = useMemo(() => {
    if (!activeSheet) return null
    return applyColumnMapping(activeSheet, mapping, {
      shipment,
      rulesPack,
    })
  }, [activeSheet, mapping, shipment, rulesPack])

  const mergedBatchResult = useMemo(() => {
    if (!isMultiSheetMerge) return null
    const chosenIndices = Array.from(selectedSheetIndices)
      .filter((i) => i >= 0 && i < sheets.length)
      .sort((a, b) => a - b)
    const chosenSheets = chosenIndices.map((i) => sheets[i]!)
    const chosenLabels = chosenIndices.map((i) => sheetFallbackBlLabels[i] ?? sheets[i]!.name)
    const activePosition = chosenIndices.indexOf(activeSheetIdx)
    return mergeMappedSheets(chosenSheets, {
      shipment,
      rulesPack,
      presets,
      target,
      mappingOverrides: activePosition >= 0 ? { [activePosition]: mapping } : undefined,
      fallbackBlLabels: chosenLabels,
    })
  }, [
    isMultiSheetMerge,
    selectedSheetIndices,
    sheets,
    sheetFallbackBlLabels,
    activeSheetIdx,
    shipment,
    rulesPack,
    presets,
    target,
    mapping,
  ])

  const detectedMeta = useMemo(() => {
    if (mergedBatchResult?.mergedMetadata) return mergedBatchResult.mergedMetadata
    if (!activeSheet) return null
    const meta = extractDebitNoteMetadata(activeSheet, mapping.headerRowIndex)
    return meta.detectedCount > 0 ? meta : null
  }, [mergedBatchResult, activeSheet, mapping.headerRowIndex])

  const taxonomyById = useMemo(
    () => new Map(rulesPack.taxonomy.charges.map((c) => [c.id, c])),
    [rulesPack.taxonomy.charges],
  )

  const handleFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return
    setLoading(true)
    setErrorMsg(null)
    try {
      const collectedSheets: ParsedSheet[] = []
      const collectedLabels: string[] = []
      for (const f of fileList) {
        const parsed = await parseFreightFile(f)
        for (const s of parsed) {
          collectedSheets.push(
            fileList.length > 1 ? { ...s, name: `${f.name.replace(/\.[^.]+$/, '')} · ${s.name}` } : s,
          )
          collectedLabels.push(f.name)
        }
      }
      setFileName(
        fileList.length === 1
          ? fileList[0]!.name
          : locale === 'zh'
            ? `${fileList[0]!.name} 等 ${fileList.length} 个文件`
            : `${fileList[0]!.name} + ${fileList.length - 1} more file(s)`,
      )
      setSheets(collectedSheets)
      setSheetFallbackBlLabels(collectedLabels)
      setActiveSheetIdx(0)
      setSelectedSheetIndices(new Set(collectedSheets.map((_, idx) => idx)))
    } catch (err) {
      if (err instanceof FileImportError) {
        if (err.code === 'UNSUPPORTED_LEGACY_XLS') {
          setErrorMsg(
            locale === 'zh'
              ? '暂不支持旧版 .xls（97-2003 二进制格式，存在已知安全漏洞）。请在 Excel / WPS 中另存为 .xlsx 或 .csv 后直接导入。'
              : 'Legacy .xls format is disabled for security. Please save as .xlsx or .csv and re-import.',
          )
        } else if (err.code === 'PDF_SCANNED_OR_EMPTY') {
          setErrorMsg(
            locale === 'zh'
              ? '检测到该 PDF 无可提取文字层（疑似扫描图片版）。请向货代索取电子版 PDF / Excel，或使用文本粘贴功能录入。'
              : 'No text layer detected in this PDF (likely a scanned image). Please use a digital PDF/Excel or paste text.',
          )
        } else {
          setErrorMsg(err.message)
        }
      } else {
        setErrorMsg(
          locale === 'zh' ? '文件解析失败，请确认格式未损坏。' : 'Failed to parse file.',
        )
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (initialFile) {
      void handleFiles([initialFile])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile])

  const handleLoadBuiltInSheet = () => {
    setErrorMsg(null)
    setFileName('sample-debit-note.xlsx')
    setSheets([
      {
        name: 'Debit Note (Demo)',
        rows: SAMPLE_DEBIT_NOTE_ROWS,
        sourceType: 'xlsx',
      },
    ])
    setSheetFallbackBlLabels(['sample-debit-note.xlsx'])
    setActiveSheetIdx(0)
    setSelectedSheetIndices(new Set([0]))
  }

  const handleLoadDualCurrencySheet = () => {
    setErrorMsg(null)
    setFileName('sample-dual-currency-debit-note.xlsx')
    setSheets([
      {
        name: 'Dual-CCY (USD+RMB)',
        rows: SAMPLE_DUAL_CURRENCY_ROWS,
        sourceType: 'xlsx',
      },
    ])
    setSheetFallbackBlLabels(['sample-dual-currency-debit-note.xlsx'])
    setActiveSheetIdx(0)
    setSelectedSheetIndices(new Set([0]))
  }

  const handleDownloadSampleXlsx = async () => {
    const blob = await buildSampleXlsxBlob()
    triggerLocalDownload(blob, 'freightlint-sample-debit-note.xlsx')
  }

  const handleDownloadDualCurrencyXlsx = async () => {
    const blob = await buildSampleDualCurrencyXlsxBlob()
    triggerLocalDownload(blob, 'freightlint-dual-currency-debit-note.xlsx')
  }

  const handleDownloadSampleCsv = () => {
    const blob = buildSampleCsvBlob()
    triggerLocalDownload(blob, 'freightlint-sample-debit-note.csv')
  }

  const handleColumnRoleChange = (colIdx: number, role: ColumnRole) => {
    setMapping((prev) => {
      const nextCols = { ...prev.columns }
      if (role !== 'ignore') {
        // Ensure uniqueness per role by clearing any previous column holding this role
        for (const [k, v] of Object.entries(nextCols)) {
          if (v === role) delete nextCols[Number(k)]
        }
      }
      if (role === 'ignore') {
        delete nextCols[colIdx]
      } else {
        nextCols[colIdx] = role
      }
      return { ...prev, columns: nextCols }
    })
  }

  const handleSavePreset = () => {
    if (!presetName.trim()) return
    const headerRow =
      activeSheet && mapping.headerRowIndex >= 0
        ? activeSheet.rows[mapping.headerRowIndex]
        : undefined
    const updated = saveMappingPreset(presetName, mapping, headerRow)
    setPresets(updated)
    setPresetName('')
  }

  const handleApplyPreset = (presetId: string) => {
    setSelectedPresetId(presetId)
    setAutoMatchedPresetNote(null)
    const found = presets.find((p) => p.id === presetId)
    if (found) {
      setMapping({
        headerRowIndex: found.mapping.headerRowIndex,
        columns: { ...found.mapping.columns },
      })
    }
  }

  const handleDeletePreset = (id: string) => {
    const updated = deleteMappingPreset(id)
    setPresets(updated)
    if (selectedPresetId === id) {
      setSelectedPresetId('')
      setAutoMatchedPresetNote(null)
    }
  }

  const toggleMergeSheet = (idx: number) => {
    setSelectedSheetIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) {
        if (next.size > 1) next.delete(idx)
      } else {
        next.add(idx)
      }
      return next
    })
  }

  const effectivePreviewRows = mergedBatchResult?.rows ?? mappedResult?.rows ?? []
  const effectiveSkippedCount = mergedBatchResult?.skippedCount ?? mappedResult?.skippedRows.length ?? 0

  const handleConfirmImport = (mode: 'replace' | 'append') => {
    if (effectivePreviewRows.length === 0) return
    const ts = Date.now()
    const billItems = effectivePreviewRows.map((r, i) => ({
      ...r.item,
      id: `file-bill-${ts}-${i + 1}`,
    }))
    const quoteItems = effectivePreviewRows.map((r, i) => ({
      ...r.quoteItem,
      id: `file-quote-${ts}-${i + 1}`,
    }))
    onApply(
      billItems,
      quoteItems,
      mode,
      applyDetectedMeta && detectedMeta ? detectedMeta : undefined,
    )
  }

  const mappedRowCount = effectivePreviewRows.length

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-import-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-zinc-700" />
            <div>
              <h2 id="file-import-title" className="text-sm font-semibold text-zinc-950">
                {locale === 'zh'
                  ? `本地导入 ${target === 'soa' ? '月结对账单 (SOA)' : target === 'bill' ? '货代账单' : '事前报价'}（Excel / CSV / PDF）`
                  : `Local Import ${target === 'soa' ? 'Monthly SOA' : target === 'bill' ? 'Invoice' : 'Quote'} (Excel / CSV / PDF)`}
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
                {locale === 'zh'
                  ? '纯浏览器本地解析（支持 Windows GBK CSV、电子版文字型 PDF 坐标还原），数据不出本地'
                  : 'Parsed 100% locally in browser memory (UTF-8/GBK CSV, XLSX, digital PDF table clustering) — zero network upload'}
              </p>
            </div>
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

        {/* Modal Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1: Dropzone */}
          {!activeSheet ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDragging(true)
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDragging(false)
                  const dropped = Array.from(e.dataTransfer.files)
                  if (dropped.length > 0) void handleFiles(dropped)
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition ${
                  isDragging
                    ? 'border-zinc-900 bg-zinc-100/70'
                    : 'border-zinc-300 bg-zinc-50/60 hover:border-zinc-500 hover:bg-zinc-50'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".xlsx,.csv,.tsv,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? [])
                    if (picked.length > 0) void handleFiles(picked)
                    e.target.value = ''
                  }}
                />
                <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700">
                  <Upload className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-semibold text-zinc-900">
                  {loading
                    ? locale === 'zh'
                      ? '正在本地解析文件...'
                      : 'Parsing file locally...'
                    : locale === 'zh'
                      ? '拖拽单份或多份货代对账单到这里，或点击选择本地文件'
                      : 'Drag & drop one or multiple Debit Notes here, or click to browse'}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {locale === 'zh'
                    ? '支持多文件批量归并（月结 SOA 自动打标提单号）、多 Sheet 合并、UTF-8/GBK CSV 与电子版文字型 PDF'
                    : 'Supports multi-file batch merge (auto-tags B/Ls for SOA), multi-sheet XLSX merge, UTF-8/GBK CSV & digital PDF'}
                </p>
              </div>

              {/* Sample File Helpers */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3">
                <div className="text-xs text-zinc-600">
                  <span className="font-semibold text-zinc-800">
                    {locale === 'zh' ? '手头暂时没有对账单？' : 'No Debit Note handy?'}
                  </span>{' '}
                  {locale === 'zh'
                    ? '可载入内置示例表格体验列映射，或下载模拟账单文件测试上传：'
                    : 'Test column mapping directly or download sample files:'}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleLoadBuiltInSheet}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    {locale === 'zh' ? '载入标准示例' : 'Standard Sample'}
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadDualCurrencySheet}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 hover:bg-zinc-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
                    {locale === 'zh' ? '双币种示例 (USD+RMB)' : 'Dual-CCY (USD+RMB)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadSampleXlsx()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    <Download className="h-3.5 w-3.5 text-zinc-400" />
                    .xlsx
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadDualCurrencyXlsx()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    <Download className="h-3.5 w-3.5 text-zinc-400" />
                    {locale === 'zh' ? '双币种.xlsx' : 'Dual.xlsx'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSampleCsv}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                  >
                    <Download className="h-3.5 w-3.5 text-zinc-400" />
                    .csv
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Step 2: Interactive Column Mapper & Sheet Inspector */
            <div className="space-y-4">
              {/* File Info & Sheet Switcher & Presets */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-4 w-4 text-teal-700" />
                  <span className="text-xs font-bold text-slate-900">{fileName}</span>
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                    {activeSheet.sourceType}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSheets([])
                      setFileName(null)
                      setErrorMsg(null)
                    }}
                    className="cursor-pointer text-xs font-medium text-teal-700 underline-offset-2 hover:underline"
                  >
                    {locale === 'zh' ? '更换文件' : 'Change file'}
                  </button>
                </div>

                {sheets.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-zinc-500">
                      {locale === 'zh'
                        ? `多表勾选合并 (${selectedSheetIndices.size}/${sheets.length})：`
                        : `Merge Sheets (${selectedSheetIndices.size}/${sheets.length}):`}
                    </span>
                    {sheets.map((s, idx) => {
                      const checked = selectedSheetIndices.has(idx)
                      return (
                        <div
                          key={s.name + idx}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold ${
                            idx === activeSheetIdx
                              ? 'border-zinc-900 bg-zinc-900 text-white'
                              : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMergeSheet(idx)}
                            aria-label={`Include ${s.name}`}
                            className="h-3 w-3 cursor-pointer rounded accent-zinc-700"
                          />
                          <button
                            type="button"
                            onClick={() => setActiveSheetIdx(idx)}
                            className="cursor-pointer"
                          >
                            {s.name}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Auto-Extracted Debit Note Header Metadata Strip */}
              {detectedMeta && target !== 'quote' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5 text-zinc-800">
                    <FileText className="h-3.5 w-3.5 text-zinc-500" />
                    <span className="font-semibold">
                      {locale === 'zh' ? '自动识别单头参数：' : 'Auto-Detected Header:'}
                    </span>
                    {detectedMeta.forwarderName && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-medium text-zinc-800">
                        {detectedMeta.forwarderName}
                      </span>
                    )}
                    {detectedMeta.shipmentRef && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-mono font-medium text-zinc-900">
                        {detectedMeta.shipmentRef}
                      </span>
                    )}
                    {detectedMeta.transportMode && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-medium text-zinc-800">
                        {detectedMeta.transportMode === 'FCL'
                          ? `${detectedMeta.containerCount ?? 1}×${detectedMeta.containerSize ?? '40HQ'}`
                          : detectedMeta.transportMode}
                      </span>
                    )}
                    {detectedMeta.incoterm && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-semibold text-zinc-900">
                        {detectedMeta.incoterm}
                      </span>
                    )}
                    {detectedMeta.originPortCode && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-mono text-zinc-700">
                        POL {detectedMeta.originPortCode}
                      </span>
                    )}
                    {detectedMeta.destinationRegion && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-mono text-zinc-700">
                        Lane {detectedMeta.destinationRegion}
                      </span>
                    )}
                    {detectedMeta.volumeCbm !== undefined && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-mono text-zinc-700">
                        {detectedMeta.volumeCbm} CBM
                      </span>
                    )}
                    {detectedMeta.actualGrossWeightKg !== undefined && (
                      <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-mono text-zinc-700">
                        {detectedMeta.actualGrossWeightKg} KG
                      </span>
                    )}
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 font-medium text-zinc-700">
                    <input
                      type="checkbox"
                      checked={applyDetectedMeta}
                      onChange={(e) => setApplyDetectedMeta(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
                    />
                    {locale === 'zh' ? '导入时同步回填发运参数' : 'Sync to Shipment Context'}
                  </label>
                </div>
              )}

              {/* Saved Forwarder Mapping Presets */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    {locale === 'zh' ? '常用货代列映射预设：' : 'Forwarder Presets:'}
                  </span>
                  <select
                    value={selectedPresetId}
                    onChange={(e) => handleApplyPreset(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800"
                  >
                    <option value="">
                      {presets.length === 0
                        ? locale === 'zh'
                          ? '暂无保存的预设'
                          : 'No saved presets'
                        : locale === 'zh'
                          ? '选择已保存货代格式...'
                          : 'Apply saved preset...'}
                    </option>
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {autoMatchedPresetNote && (
                    <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      {locale === 'zh'
                        ? `表头指纹自动命中：${autoMatchedPresetNote}`
                        : `Auto-Matched Preset: ${autoMatchedPresetNote}`}
                    </span>
                  )}
                  {selectedPresetId && (
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(selectedPresetId)}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title={locale === 'zh' ? '删除此预设' : 'Delete preset'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder={locale === 'zh' ? '如：XX货代月结表' : 'Preset name...'}
                    className="w-36 rounded-lg border border-slate-200 px-2.5 py-1 text-xs focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!presetName.trim()}
                    onClick={handleSavePreset}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    {locale === 'zh' ? '存为预设' : 'Save'}
                  </button>
                </div>
              </div>

              {/* Interactive Column Mapper Matrix */}
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    {locale === 'zh'
                      ? '步骤 1：核对列映射与表头行（点击左侧行号可切换表头行）'
                      : 'Step 1: Verify Column Mapping & Header Row (click row label to set header)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMapping((prev) => ({ ...prev, headerRowIndex: -1 }))}
                    className="cursor-pointer text-[11px] font-medium text-slate-500 hover:text-slate-900"
                  >
                    {locale === 'zh' ? '无表头模式 (从第 1 行读取)' : 'No header row (start at row 1)'}
                  </button>
                </div>

                <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-100">
                      <tr>
                        <th className="w-24 whitespace-nowrap border-b border-slate-200 px-2 py-2 text-[11px] font-semibold text-slate-500">
                          {locale === 'zh' ? '行类型' : 'Row'}
                        </th>
                        {Array.from({ length: maxColCount }, (_, colIdx) => {
                          const role = mapping.columns[colIdx] ?? 'ignore'
                          const active = role !== 'ignore'
                          return (
                            <th
                              key={colIdx}
                              className="min-w-[120px] border-b border-l border-slate-200 px-2 py-2"
                            >
                              <select
                                value={role}
                                onChange={(e) =>
                                  handleColumnRoleChange(colIdx, e.target.value as ColumnRole)
                                }
                                className={`w-full rounded-md border px-1.5 py-1 text-[11px] font-semibold focus:outline-none ${
                                  active
                                    ? 'border-teal-500 bg-teal-50 text-teal-900'
                                    : 'border-slate-300 bg-white text-slate-500'
                                }`}
                              >
                                {COLUMN_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {ROLE_LABELS[locale][r]}
                                  </option>
                                ))}
                              </select>
                            </th>
                          )
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSheet.rows.slice(0, 15).map((row, rowIdx) => {
                        const isHeader = rowIdx === mapping.headerRowIndex
                        const isBeforeHeader =
                          mapping.headerRowIndex >= 0 && rowIdx < mapping.headerRowIndex
                        const skipped = mappedResult?.skippedRows.find((s) => s.rowIndex === rowIdx)
                        return (
                          <tr
                            key={rowIdx}
                            className={
                              isHeader
                                ? 'bg-slate-900 text-white'
                                : isBeforeHeader || skipped
                                  ? 'bg-slate-50 text-slate-400'
                                  : 'bg-white text-slate-800'
                            }
                          >
                            <td className="whitespace-nowrap px-2 py-1.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setMapping((prev) => ({ ...prev, headerRowIndex: rowIdx }))
                                }
                                className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isHeader
                                    ? 'bg-teal-500 text-white'
                                    : skipped?.reason === 'footer'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-200/80 text-slate-600 hover:bg-slate-300'
                                }`}
                              >
                                {isHeader
                                  ? locale === 'zh'
                                    ? `#${rowIdx + 1} 表头`
                                    : `#${rowIdx + 1} Header`
                                  : skipped?.reason === 'footer'
                                    ? locale === 'zh'
                                      ? `#${rowIdx + 1} 合计略过`
                                      : `#${rowIdx + 1} Footer`
                                    : `#${rowIdx + 1}`}
                              </button>
                            </td>
                            {Array.from({ length: maxColCount }, (_, colIdx) => (
                              <td
                                key={colIdx}
                                className="max-w-[200px] truncate border-l border-slate-100 px-2 py-1.5"
                                title={row[colIdx] ?? ''}
                              >
                                {row[colIdx] ?? ''}
                              </td>
                            ))}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mapped Preview Summary */}
              {(mappedResult || mergedBatchResult) && (
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 font-semibold text-zinc-900">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      {locale === 'zh'
                        ? `步骤 2：已成功提取 ${mappedRowCount} 条费用明细${isMultiSheetMerge ? `（已合并 ${selectedSheetIndices.size} 张工作表）` : ''}（自动略过 ${effectiveSkippedCount} 行抬头/合计行）`
                        : `Step 2: Ready to import ${mappedRowCount} line items${isMultiSheetMerge ? ` (merged ${selectedSheetIndices.size} sheets)` : ''} (${effectiveSkippedCount} header/footer rows skipped)`}
                    </span>
                  </div>
                  {mappedRowCount > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {effectivePreviewRows.slice(0, 8).map((r) => {
                        const entry = r.canonicalId ? taxonomyById.get(r.canonicalId) : undefined
                        return (
                          <span
                            key={r.item.id}
                            className="num-tabular inline-flex items-center gap-1 rounded border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-700"
                          >
                            <span className="font-semibold text-zinc-900">{r.item.rawName}</span>
                            {entry && (
                              <span className="rounded bg-zinc-100 px-1 text-[10px] font-medium text-zinc-600">
                                {locale === 'zh' ? entry.nameZh : entry.nameEn}
                              </span>
                            )}
                            <span className="text-zinc-500">
                              {formatMoney(toMinor(r.item.billedAmount, r.item.currency), r.item.currency)}
                            </span>
                          </span>
                        )
                      })}
                      {mappedRowCount > 8 && (
                        <span className="self-center text-[11px] text-zinc-500">
                          +{mappedRowCount - 8} {locale === 'zh' ? '更多' : 'more'}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
          >
            {locale === 'zh' ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={mappedRowCount === 0}
            onClick={() => handleConfirmImport('append')}
            className="cursor-pointer rounded-md border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {locale === 'zh' ? `追加到末尾 (${mappedRowCount})` : `Append (${mappedRowCount})`}
          </button>
          <button
            type="button"
            disabled={mappedRowCount === 0}
            onClick={() => handleConfirmImport('replace')}
            className="cursor-pointer rounded-md bg-zinc-950 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {locale === 'zh' ? `替换当前明细 (${mappedRowCount})` : `Replace Current (${mappedRowCount})`}
          </button>
        </div>
      </div>
    </div>
  )
}
