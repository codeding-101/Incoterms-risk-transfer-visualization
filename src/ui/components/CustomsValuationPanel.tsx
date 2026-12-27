import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Copy, Landmark, ShieldCheck } from 'lucide-react'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  buildCustomsBrokerMemoText,
  CUSTOMS_REGIMES,
  evaluateCustomsValuation,
  inferDefaultCustomsRegime,
  type CustomsLineTreatment,
  type CustomsRegimeId,
} from '@/domain/customs/customsValuation'
import { formatMoney } from '@/domain/primitives/money'
import type { Locale } from '../i18n'

interface CustomsValuationPanelProps {
  locale: Locale
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
}

const REGIME_ORDER: CustomsRegimeId[] = [
  'CHINA_GACC',
  'US_CBP',
  'EU_UCC',
  'UK_HMRC',
  'AU_ABF',
]

export function CustomsValuationPanel({
  locale,
  shipment,
  billItems,
  report,
}: CustomsValuationPanelProps) {
  const isZh = locale === 'zh'
  const inferred = inferDefaultCustomsRegime(shipment)
  const [regimeId, setRegimeId] = useState<CustomsRegimeId>(inferred)
  const [dutyRateInput, setDutyRateInput] = useState<string>(
    String(CUSTOMS_REGIMES[inferred].defaultDutyRatePct),
  )
  const [vatRateInput, setVatRateInput] = useState<string>(
    String(CUSTOMS_REGIMES[inferred].defaultImportVatRatePct),
  )
  const [useAuditedPayable, setUseAuditedPayable] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const nextRegime = inferDefaultCustomsRegime(shipment)
    setRegimeId(nextRegime)
    setDutyRateInput(String(CUSTOMS_REGIMES[nextRegime].defaultDutyRatePct))
    setVatRateInput(String(CUSTOMS_REGIMES[nextRegime].defaultImportVatRatePct))
  }, [shipment.destinationRegion, shipment.destinationPortCode])

  const handleSelectRegime = (next: CustomsRegimeId) => {
    setRegimeId(next)
    setDutyRateInput(String(CUSTOMS_REGIMES[next].defaultDutyRatePct))
    setVatRateInput(String(CUSTOMS_REGIMES[next].defaultImportVatRatePct))
  }

  const dutyRatePct = Math.max(0, Number(dutyRateInput) || 0)
  const importVatRatePct = Math.max(0, Number(vatRateInput) || 0)

  const result = useMemo(
    () =>
      evaluateCustomsValuation({
        shipment,
        billItems,
        report,
        regimeId,
        dutyRatePct,
        importVatRatePct,
        useAuditedPayable,
      }),
    [shipment, billItems, report, regimeId, dutyRatePct, importVatRatePct, useAuditedPayable],
  )

  const handleCopyMemo = async () => {
    const memo = buildCustomsBrokerMemoText(result, shipment, locale)
    try {
      await navigator.clipboard.writeText(memo)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard unavailable
    }
  }

  const ccy = result.currency

  const badgeForTreatment = (treatment: CustomsLineTreatment) => {
    if (treatment === 'dutiable') {
      return {
        label: isZh ? '应税完税' : 'DUTIABLE',
        cls: 'border-zinc-300 bg-zinc-100 text-zinc-900',
      }
    }
    if (treatment === 'gst_only') {
      return {
        label: isZh ? '免关税·计GST' : 'GST-ONLY',
        cls: 'border-amber-200 bg-amber-50 text-amber-800',
      }
    }
    if (treatment === 'non_dutiable') {
      return {
        label: isZh ? '依法可扣减' : 'DEDUCTIBLE',
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      }
    }
    return {
      label: isZh ? '待核实环节' : 'REVIEW',
      cls: 'border-amber-200 bg-amber-50 text-amber-800',
    }
  }

  return (
    <section
      className="rounded-lg border border-zinc-200 bg-white p-4 text-xs"
      aria-label="Customs Valuation Freight Reconciler"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-100 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-950">
            <Landmark className="h-3.5 w-3.5 text-zinc-500" />
            {isZh
              ? '关务完税价格与运费拆分核对 (WTO Art. 8)'
              : 'Customs Valuation & Freight Duty-Base Reconciler (WTO Art. 8)'}
          </span>
          <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
            {result.regime.basis === 'FOB_DUTY_CIF_GST' ? 'FOB Duty / VoTI GST' : `${result.regime.basis} Basis`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-600">
            <input
              type="checkbox"
              checked={useAuditedPayable}
              onChange={(e) => setUseAuditedPayable(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
            />
            {isZh ? '基于审定应付（剔除多收）' : 'Use audited payable'}
          </label>
          <button
            type="button"
            onClick={() => void handleCopyMemo()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-zinc-800"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied
              ? isZh
                ? '已复制报关拆分函'
                : 'Copied Broker Memo'
              : isZh
                ? '复制《报关行运费拆分函》'
                : 'Copy Broker Split Memo'}
          </button>
        </div>
      </div>

      {/* Controls Strip */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 text-zinc-600">
          <span className="text-[11px] font-medium">{isZh ? '进口关区口径' : 'Jurisdiction'}</span>
          <select
            value={regimeId}
            onChange={(e) => handleSelectRegime(e.target.value as CustomsRegimeId)}
            className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
          >
            {REGIME_ORDER.map((id) => (
              <option key={id} value={id}>
                {isZh ? CUSTOMS_REGIMES[id].nameZh : CUSTOMS_REGIMES[id].nameEn}
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5 text-zinc-600">
          <span className="text-[11px]">{isZh ? '关税率 (%)' : 'Duty (%)'}</span>
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            value={dutyRateInput}
            onChange={(e) => setDutyRateInput(e.target.value)}
            className="num-tabular w-16 rounded-md border border-zinc-200 px-2 py-1 font-mono text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <label className="inline-flex items-center gap-1.5 text-zinc-600">
          <span className="text-[11px]">
            {isZh ? `${result.regime.vatLabelZh} (%)` : `${result.regime.vatLabelEn} (%)`}
          </span>
          <input
            type="number"
            min={0}
            max={50}
            step="0.5"
            value={vatRateInput}
            onChange={(e) => setVatRateInput(e.target.value)}
            className="num-tabular w-16 rounded-md border border-zinc-200 px-2 py-1 font-mono text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </label>

        <span className="text-[10px] text-zinc-400">
          {isZh ? result.regime.statuteZh : result.regime.statuteEn}
        </span>
      </div>

      {/* 3-Column Swiss Summary */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-md border border-zinc-200 bg-zinc-50/60 px-3 py-2.5">
          <p className="text-[10px] font-medium text-zinc-500">
            {isZh ? '应计入完税价格运费 (Dutiable)' : 'Dutiable Freight Base'}
          </p>
          <p className="num-tabular mt-1 text-base font-semibold text-zinc-950">
            {formatMoney(result.dutiableMinor, ccy)}
          </p>
          {result.gstOnlyMinor > 0 && (
            <p className="num-tabular mt-0.5 text-[10px] text-amber-800">
              {isZh ? '另含免关税/仅计GST运费：' : 'Plus GST-only freight: '}
              {formatMoney(result.gstOnlyMinor, ccy)}
            </p>
          )}
        </div>

        <div className="rounded-md border border-emerald-200/80 bg-emerald-50/40 px-3 py-2.5">
          <p className="text-[10px] font-medium text-emerald-800">
            {isZh ? '依法可扣减非完税项 (Non-Dutiable)' : 'Legally Deductible (Non-Dutiable)'}
          </p>
          <p className="num-tabular mt-1 text-base font-semibold text-emerald-900">
            {formatMoney(result.nonDutiableMinor, ccy)}
          </p>
          {result.reviewRequiredMinor > 0 && (
            <p className="num-tabular mt-0.5 text-[10px] text-amber-800">
              {isZh ? '另有待核实项：' : 'Needs review: '}
              {formatMoney(result.reviewRequiredMinor, ccy)}
            </p>
          )}
        </div>

        <div className="rounded-md border border-zinc-200 bg-white px-3 py-2.5">
          <p className="text-[10px] font-medium text-zinc-500">
            {isZh ? '避免多缴关税 + 进口增值税' : 'Duty + Import VAT/GST Overpayment Saved'}
          </p>
          <p className="num-tabular mt-1 text-base font-semibold text-emerald-700">
            {formatMoney(result.totalTaxOverpaymentAvoidedMinor, ccy)}
          </p>
          <p className="num-tabular mt-0.5 text-[10px] text-zinc-500">
            {isZh
              ? `关税 ${formatMoney(result.overpaidDutyAvoidedMinor, ccy)} + 增值税/GST ${formatMoney(result.overpaidVatAvoidedMinor, ccy)}`
              : `Duty ${formatMoney(result.overpaidDutyAvoidedMinor, ccy)} + VAT/GST ${formatMoney(result.overpaidVatAvoidedMinor, ccy)}`}
          </p>
        </div>
      </div>

      {/* Incoterms Double-Counting / Omission Advisory */}
      {result.incotermWarningZh && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span>{isZh ? result.incotermWarningZh : result.incotermWarningEn}</span>
        </div>
      )}

      {/* Itemized Classification Table */}
      {result.lines.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-md border border-zinc-200">
          <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50 text-[10px] font-semibold uppercase text-zinc-500">
                <th className="px-3 py-1.5">{isZh ? '费用项目' : 'Charge'}</th>
                <th className="px-2.5 py-1.5 text-right">{isZh ? '核定金额' : 'Amount'}</th>
                <th className="px-2.5 py-1.5">{isZh ? '关务属性' : 'Valuation'}</th>
                <th className="px-3 py-1.5">{isZh ? '法定判定依据' : 'Statutory Basis'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {result.lines.map((line) => {
                const badge = badgeForTreatment(line.treatment)
                return (
                  <tr key={line.lineItemId}>
                    <td className="px-3 py-1.5 font-medium text-zinc-900">{line.rawName}</td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-zinc-800">
                      {formatMoney(line.amountMinor, ccy)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-zinc-600">
                      {isZh ? line.reasonZh : line.reasonEn}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between text-[10px] text-zinc-400">
        <span>
          {isZh
            ? '仅供报关前运费口径核对与拆分说明参考，最终申报以报关行与主管海关审定为准。'
            : 'For pre-entry freight valuation reconciliation; final customs entry remains subject to broker & customs review.'}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-zinc-500">
          <ShieldCheck className="h-3 w-3" />
          SHA-256: {result.evidenceStamp.shortCode}
        </span>
      </div>
    </section>
  )
}
