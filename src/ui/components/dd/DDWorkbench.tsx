import { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowRightLeft,
  CalendarDays,
  Download,
  Layers,
  Printer,
  Scale,
  Upload,
} from 'lucide-react'
import type { CurrencyCode, DDTariffTemplate, RulesPack } from '@/rules/types'
import { DEFAULT_RULES_PACK } from '@/rules'
import {
  calculateDD,
  type DDCalculationInput,
  type DisputedDayEntry,
  type DisputeReasonCode,
} from '@/domain/dd/ddCalculator'
import {
  calculateDDBatch,
  type DDContainerRowInput,
} from '@/domain/dd/ddBatchCalculator'
import {
  buildDefaultFmcInput,
  buildOverdueSampleFmcInput,
  evaluateFmcCompliance,
  type FmcComplianceInput,
} from '@/domain/dd/fmcCompliance'
import { buildDDInputFromTemplate } from '@/domain/dd/ddTemplates'
import { fromMinor } from '@/domain/primitives/money'
import { DD_BATCH_DEMO_ROWS } from '@/demos/ddBatchDemo'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { DDKpiStrip } from './DDKpiStrip'
import { DDConfigPanel } from './DDConfigPanel'
import { DDTierEditor } from './DDTierEditor'
import { DDTimelineGrid } from './DDTimelineGrid'
import { DDBatchPanel } from './DDBatchPanel'
import { DDFmcCompliancePanel } from './DDFmcCompliancePanel'
import { DDClaimPrintModal } from './DDClaimPrintModal'
import { DDNegotiationSimulatorPanel } from './DDNegotiationSimulatorPanel'
import type { Locale } from '../../i18n'

export interface DDSingleBillSyncPayload {
  currency: CurrencyCode
  invoicedMajor: number
  auditedMajor: number
  containerCount: number
  note: string
}

interface DDWorkbenchProps {
  locale: Locale
  activeTemplateId: string | null
  input: DDCalculationInput
  rulesPack?: RulesPack
  shipmentRef?: string
  onChange: (next: DDCalculationInput, templateId?: string | null) => void
  onSyncToSingleBill?: (payload: DDSingleBillSyncPayload) => void
}

export function DDWorkbench({
  locale,
  activeTemplateId,
  input,
  rulesPack = DEFAULT_RULES_PACK,
  shipmentRef,
  onChange,
  onSyncToSingleBill,
}: DDWorkbenchProps) {
  const jsonInputRef = useRef<HTMLInputElement>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [workMode, setWorkMode] = useState<'single' | 'batch' | 'negotiate'>('single')
  const [printModalOpen, setPrintModalOpen] = useState(false)
  const [fmcInput, setFmcInput] = useState<FmcComplianceInput>(() => buildDefaultFmcInput(input))
  const [batchRows, setBatchRows] = useState<DDContainerRowInput[]>(() =>
    DD_BATCH_DEMO_ROWS.map((r) => ({ ...r, disputedDays: r.disputedDays ? [...r.disputedDays] : [] })),
  )
  const [selectedBatchRowId, setSelectedBatchRowId] = useState<string | null>(
    DD_BATCH_DEMO_ROWS[0]?.id ?? null,
  )

  const calcOutcome = useMemo(() => {
    try {
      return { result: calculateDD(input), error: null as string | null }
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Invalid D&D parameters',
      }
    }
  }, [input])

  const batchSummary = useMemo(
    () => (workMode === 'batch' ? calculateDDBatch(input, batchRows) : null),
    [workMode, input, batchRows],
  )

  const fmcReport = useMemo(() => {
    const billedMinor =
      workMode === 'batch' && batchSummary
        ? batchSummary.totalBilledMinor
        : calcOutcome.result?.billedTotalMinor ?? calcOutcome.result?.strictTotalMinor ?? 0
    return evaluateFmcCompliance(fmcInput, {
      ddResult: workMode === 'single' ? calcOutcome.result : null,
      billedTotalMinor: billedMinor,
      currency: input.currency,
    })
  }, [fmcInput, workMode, batchSummary, calcOutcome.result, input.currency])

  const handleSyncToSingleBill = () => {
    if (!onSyncToSingleBill) return
    const invoicedMinor =
      workMode === 'batch' && batchSummary
        ? batchSummary.totalBilledMinor
        : calcOutcome.result?.billedTotalMinor ?? calcOutcome.result?.strictTotalMinor ?? 0
    const rawAuditedMinor =
      workMode === 'batch' && batchSummary
        ? batchSummary.totalAuditedMinor
        : calcOutcome.result?.auditedTotalMinor ?? 0
    const auditedMinor =
      fmcInput.enabled && fmcReport.paymentObligationEliminated ? 0 : rawAuditedMinor
    const ccy = input.currency
    const cntrCount =
      workMode === 'batch' && batchSummary ? batchSummary.containerCount : input.containerCount
    const fmcTag =
      fmcInput.enabled && fmcReport.paymentObligationEliminated
        ? ' · 46 CFR § 541.5 Statutory Waiver'
        : ''
    onSyncToSingleBill({
      currency: ccy,
      invoicedMajor: fromMinor(invoicedMinor, ccy),
      auditedMajor: fromMinor(auditedMinor, ccy),
      containerCount: cntrCount,
      note: `${input.dischargeDate} -> ${input.emptyReturnDate} (${cntrCount} cntr)${fmcTag}`,
    })
  }

  const handleSelectTemplate = (template: DDTariffTemplate) => {
    const next = buildDDInputFromTemplate(
      template,
      {
        dischargeDate: input.dischargeDate,
        availableDate: input.availableDate,
        gateOutFullDate: input.gateOutFullDate,
        emptyReturnDate: input.emptyReturnDate,
        containerCount: input.containerCount,
        billedAmount: input.billedAmount,
        disputedDays: input.disputedDays,
      },
      rulesPack,
    )
    onChange(next, template.id)
  }

  const handleToggleDisputedDay = (date: string, reason: DisputeReasonCode) => {
    const current = input.disputedDays ?? []
    const exists = current.some((d) => d.date === date)
    const nextDisputes = exists
      ? current.filter((d) => d.date !== date)
      : [...current, { date, reason }]
    onChange({ ...input, disputedDays: nextDisputes }, activeTemplateId)
  }

  const handleUpdateDisputedDay = (date: string, patch: Partial<DisputedDayEntry>) => {
    const nextDisputes = (input.disputedDays ?? []).map((d) =>
      d.date === date ? { ...d, ...patch } : d,
    )
    onChange({ ...input, disputedDays: nextDisputes }, activeTemplateId)
  }

  const handleExportScheduleJson = () => {
    const payload = JSON.stringify(input, null, 2)
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
    triggerLocalDownload(blob, `freightlint-dd-config-${input.dischargeDate}.json`)
  }

  const handleImportScheduleJson = async (file: File) => {
    setImportError(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as Partial<DDCalculationInput>
      if (!parsed.dischargeDate || !parsed.gateOutFullDate || !parsed.emptyReturnDate) {
        throw new Error('Missing required D&D dates')
      }
      onChange(
        {
          ...input,
          ...parsed,
        },
        null,
      )
    } catch {
      setImportError(
        locale === 'zh'
          ? 'JSON 费率配置格式无效，请导入由 FreightLint 导出的 D&D 配置文件。'
          : 'Invalid D&D JSON file format.',
      )
    }
  }

  const safeCombined = input.combinedSchedule ?? {
    freeDays: 7,
    tiers: [{ fromDay: 1, toDay: null, dailyRate: 120 }],
  }
  const safeDemurrage = input.demurrageSchedule ?? {
    freeDays: 4,
    tiers: [{ fromDay: 1, toDay: null, dailyRate: 230 }],
  }
  const safeDetention = input.detentionSchedule ?? {
    freeDays: 4,
    tiers: [{ fromDay: 1, toDay: null, dailyRate: 175 }],
  }

  const activeTemplateName = useMemo(() => {
    const found = rulesPack.ddTariffs.templates.find((t) => t.id === activeTemplateId)
    return found ? (locale === 'zh' ? found.portNameZh : found.portNameEn) : undefined
  }, [rulesPack.ddTariffs.templates, activeTemplateId, locale])

  return (
    <div className="space-y-3.5">
      {/* Workbench Header + Mode Switch + JSON Config Import/Export */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-950 text-white">
            <CalendarDays className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-zinc-950">
              {locale === 'zh'
                ? 'D&D 滞港滞箱费逐日核查与多柜批量抗辩台'
                : 'Demurrage & Detention (D&D) Day-by-Day & Multi-Container Verifier'}
            </h1>
            <p className="mt-0.5 text-xs text-zinc-500">
              {locale === 'zh'
                ? '基于纯 UTC 日历算术（规避跨时区/夏令时偏移），支持单柜逐日精算或导入船东多柜 Excel/CSV 账单批量核减。'
                : 'Pure UTC calendar arithmetic (DST-immune) with single-container & multi-container carrier invoice batch auditing.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Single vs Multi-Container Mode Switch */}
          <div className="flex items-center rounded-md border border-zinc-200 bg-zinc-100 p-0.5">
            <button
              type="button"
              onClick={() => setWorkMode('single')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                workMode === 'single'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '单柜逐日精算' : 'Single Cntr'}
            </button>
            <button
              type="button"
              onClick={() => setWorkMode('batch')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                workMode === 'batch'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <Layers className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '多柜账单批量复核' : 'Multi-Cntr Batch'}
              <span className="num-tabular rounded bg-zinc-200/80 px-1.5 text-[10px] font-semibold text-zinc-700">
                {batchRows.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setWorkMode('negotiate')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition ${
                workMode === 'negotiate'
                  ? 'bg-white text-zinc-950 shadow-2xs'
                  : 'text-zinc-500 hover:text-zinc-900'
              }`}
            >
              <Scale className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '免箱期谈判 (RFP)' : 'RFP Simulator'}
            </button>
          </div>

          <input
            ref={jsonInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleImportScheduleJson(file)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <Upload className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '导入配置 JSON' : 'Import JSON'}
          </button>
          <button
            type="button"
            onClick={handleExportScheduleJson}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <Download className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '导出配置 JSON' : 'Export JSON'}
          </button>

          {onSyncToSingleBill && (
            <button
              type="button"
              onClick={handleSyncToSingleBill}
              disabled={workMode === 'single' && !calcOutcome.result}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 text-zinc-400" />
              {locale === 'zh' ? '同步至单票审计' : 'Sync to Single Bill'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setPrintModalOpen(true)}
            disabled={workMode === 'single' && !calcOutcome.result}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            {locale === 'zh' ? '打印 A4 抗辩函' : 'Print A4 Letter'}
          </button>
        </div>
      </div>

      {importError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{importError}</span>
        </div>
      )}

      {workMode === 'single' && calcOutcome.result && (
        <DDKpiStrip locale={locale} result={calcOutcome.result} />
      )}

      <DDConfigPanel
        locale={locale}
        activeTemplateId={activeTemplateId}
        input={input}
        rulesPack={rulesPack}
        onSelectTemplate={handleSelectTemplate}
        onChange={(next) => onChange(next, activeTemplateId)}
      />

      {workMode === 'negotiate' ? (
        <DDNegotiationSimulatorPanel
          locale={locale}
          baseInput={input}
          activeTemplateName={activeTemplateName}
          rulesPack={rulesPack}
        />
      ) : (
        <>
          <DDTierEditor
            locale={locale}
            mode={input.mode}
            currency={input.currency}
            combinedSchedule={safeCombined}
            demurrageSchedule={safeDemurrage}
            detentionSchedule={safeDetention}
            onChangeCombined={(sched) => onChange({ ...input, combinedSchedule: sched }, null)}
            onChangeDemurrage={(sched) => onChange({ ...input, demurrageSchedule: sched }, null)}
            onChangeDetention={(sched) => onChange({ ...input, detentionSchedule: sched }, null)}
          />

          <DDFmcCompliancePanel
            locale={locale}
            currency={input.currency}
            input={fmcInput}
            report={fmcReport}
            onChange={setFmcInput}
            onLoadOverdueSample={() => setFmcInput(buildOverdueSampleFmcInput(input, calcOutcome.result))}
          />

          {workMode === 'batch' ? (
            <DDBatchPanel
              locale={locale}
              baseInput={input}
              activeTemplateName={activeTemplateName}
              rows={batchRows}
              selectedRowId={selectedBatchRowId}
              onChangeRows={setBatchRows}
              onSelectRow={setSelectedBatchRowId}
              onLoadDemo={() => {
                const fresh = DD_BATCH_DEMO_ROWS.map((r) => ({
                  ...r,
                  disputedDays: r.disputedDays ? [...r.disputedDays] : [],
                }))
                setBatchRows(fresh)
                setSelectedBatchRowId(fresh[0]?.id ?? null)
              }}
            />
          ) : calcOutcome.error ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-4 text-xs font-medium text-rose-800">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" />
              <span>
                {locale === 'zh'
                  ? `日期参数存在倒挂或无效（需满足：卸船日 ≤ 提重柜日 ≤ 还空箱日）：${calcOutcome.error}`
                  : `Invalid date sequence (requires Discharge ≤ Gate-Out ≤ Empty Return): ${calcOutcome.error}`}
              </span>
            </div>
          ) : (
            calcOutcome.result && (
              <DDTimelineGrid
                locale={locale}
                result={calcOutcome.result}
                disputedDays={input.disputedDays ?? []}
                onToggleDisputedDay={handleToggleDisputedDay}
                onUpdateDisputedDay={handleUpdateDisputedDay}
                onClearDisputes={() => onChange({ ...input, disputedDays: [] }, activeTemplateId)}
              />
            )
          )}
        </>
      )}

      {printModalOpen && (
        <DDClaimPrintModal
          locale={locale}
          workMode={workMode === 'batch' ? 'batch' : 'single'}
          input={input}
          singleResult={calcOutcome.result}
          batchSummary={batchSummary}
          fmcReport={fmcInput.enabled ? fmcReport : null}
          activeTemplateName={activeTemplateName}
          defaultReferenceNo={shipmentRef}
          onClose={() => setPrintModalOpen(false)}
        />
      )}
    </div>
  )
}
