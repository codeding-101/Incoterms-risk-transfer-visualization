import { useState } from 'react'
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Gavel,
  Scale,
} from 'lucide-react'
import {
  FMC_ELEMENT_SPECS,
  type FmcBilledPartyRole,
  type FmcBillingPartyType,
  type FmcComplianceInput,
  type FmcComplianceReport,
} from '@/domain/dd/fmcCompliance'
import { formatMoney } from '@/domain/primitives/money'
import type { CurrencyCode } from '@/rules/types'
import type { Locale } from '../../i18n'

interface DDFmcCompliancePanelProps {
  locale: Locale
  currency: CurrencyCode
  input: FmcComplianceInput
  report: FmcComplianceReport
  onChange: (next: FmcComplianceInput) => void
  onLoadOverdueSample: () => void
}

export function DDFmcCompliancePanel({
  locale,
  currency,
  input,
  report,
  onChange,
  onLoadOverdueSample,
}: DDFmcCompliancePanelProps) {
  const [expanded, setExpanded] = useState(input.enabled)

  const handleToggleEnabled = (nextEnabled: boolean) => {
    onChange({ ...input, enabled: nextEnabled })
    if (nextEnabled) setExpanded(true)
  }

  const handleLoadSample = () => {
    onLoadOverdueSample()
    setExpanded(true)
  }

  const verdictBanner =
    report.verdictStatus === 'obligation_eliminated'
      ? {
          cls: 'border-red-200 bg-red-50/70 text-red-900',
          icon: <AlertOctagon className="h-4 w-4 shrink-0 text-red-700" />,
          title:
            locale === 'zh'
              ? `依据 46 CFR § 541.5，受票方依法免除本笔 D&D 付款义务（可主张全额豁免 ${formatMoney(report.statutoryWaiverPotentialMinor, currency)}）`
              : `Payment Obligation Eliminated Under 46 CFR § 541.5 (Statutory Waiver Potential: ${formatMoney(report.statutoryWaiverPotentialMinor, currency)})`,
        }
      : report.verdictStatus === 'mitigation_grounds'
        ? {
            cls: 'border-amber-200 bg-amber-50/70 text-amber-900',
            icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />,
            title:
              locale === 'zh'
                ? `命中 ${report.findings.length} 项 FMC 减免/程序抗辩依据（含 § 545.5 激励原则免责 ${report.incentiveExcusedDays} 天）`
                : `${report.findings.length} FMC Mitigation / Procedural Ground(s) Identified (${report.incentiveExcusedDays} § 545.5 Non-Fault Day(s))`,
          }
        : {
            cls: 'border-emerald-200 bg-emerald-50/60 text-emerald-900',
            icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />,
            title:
              locale === 'zh'
                ? `符合 46 CFR Part 541 形式要件（开票耗时 ${report.daysToInvoice} / 30 自然日，6 项必备要件齐全）`
                : `Compliant with 46 CFR Part 541 Formal Rules (Issued in ${report.daysToInvoice}/30 Calendar Days, All 6 § 541.6 Elements Present)`,
          }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex cursor-pointer items-center gap-2 text-left"
        >
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-zinc-400" />
          )}
          <Gavel className="h-4 w-4 text-zinc-700" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold tracking-tight text-zinc-950">
                {locale === 'zh'
                  ? '美国 FMC 46 CFR Part 541 滞期费法定合规审计（OSRA 2022）'
                  : 'US FMC 46 CFR Part 541 D&D Statutory Compliance Audit (OSRA 2022)'}
              </h2>
              {input.enabled && report.paymentObligationEliminated && (
                <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                  {locale === 'zh' ? '§ 541.5 依法免付' : '§ 541.5 Obligation Eliminated'}
                </span>
              )}
              {input.enabled && !report.paymentObligationEliminated && report.findings.length > 0 && (
                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                  {locale === 'zh'
                    ? `${report.findings.length} 项抗辩依据`
                    : `${report.findings.length} Mitigation Grounds`}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              {locale === 'zh'
                ? '核查 30 日开票法定时限 (§ 541.7)、适格受票主体 (§ 541.4)、6 项必填账单要件 (§ 541.6) 与激励原则 (§ 545.5)'
                : 'Checks 30-day invoicing clock (§ 541.7), proper billed party (§ 541.4), 6 mandatory § 541.6 elements & § 545.5 Incentive Principle'}
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadSample}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
          >
            <Scale className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '载入超时开票样本 (+38天)' : 'Load Overdue Sample (+38d)'}
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700">
            <input
              type="checkbox"
              checked={input.enabled}
              onChange={(e) => handleToggleEnabled(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
            />
            <span>{locale === 'zh' ? '附入正式抗辩函' : 'Include in A4 Letter'}</span>
          </label>
        </div>
      </div>

      {/* Collapsible Body */}
      {expanded && (
        <div className="space-y-4 border-t border-zinc-200 px-4 py-4">
          {/* Statutory Clock & Party Inputs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="block text-[11px]">
              <span className="font-medium text-zinc-600">
                {locale === 'zh' ? '开票主体类型 (§ 541.7)' : 'Billing Party (§ 541.7)'}
              </span>
              <select
                value={input.billingPartyType}
                onChange={(e) =>
                  onChange({
                    ...input,
                    enabled: true,
                    billingPartyType: e.target.value as FmcBillingPartyType,
                  })
                }
                className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              >
                <option value="vocc">
                  {locale === 'zh' ? 'VOCC 船东（计费终日 +30天）' : 'VOCC Ocean Carrier (+30d)'}
                </option>
                <option value="nvocc">
                  {locale === 'zh' ? 'NVOCC 货代（收船东单 +30天）' : 'NVOCC Forwarder (+30d pass-through)'}
                </option>
              </select>
            </label>

            <label className="block text-[11px]">
              <span className="font-medium text-zinc-600">
                {locale === 'zh' ? '我方受票身份 (§ 541.4)' : 'Billed Party Role (§ 541.4)'}
              </span>
              <select
                value={input.billedPartyRole}
                onChange={(e) =>
                  onChange({
                    ...input,
                    enabled: true,
                    billedPartyRole: e.target.value as FmcBilledPartyRole,
                  })
                }
                className="mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              >
                <option value="consignee">
                  {locale === 'zh' ? '收货人 (Consignee · 适格)' : 'Consignee (Proper)'}
                </option>
                <option value="contracting_shipper">
                  {locale === 'zh' ? '订舱签约方 (Shipper/BCO · 适格)' : 'Contracting Shipper (Proper)'}
                </option>
                <option value="notify_party">
                  {locale === 'zh' ? '通知方 (Notify Party · 违规)' : 'Notify Party (Improper)'}
                </option>
                <option value="trucker_broker">
                  {locale === 'zh' ? '拖车行 / 报关行 (违规)' : 'Trucker / Broker (Improper)'}
                </option>
              </select>
            </label>

            <label className="block text-[11px]">
              <span className="font-medium text-zinc-600">
                {input.billingPartyType === 'nvocc'
                  ? locale === 'zh'
                    ? '收到船东账单日'
                    : 'VOCC Invoice Recv Date'
                  : locale === 'zh'
                    ? '最后计费发生日'
                    : 'Last Charge Incurred'}
              </span>
              <input
                type="date"
                value={
                  input.billingPartyType === 'nvocc'
                    ? input.voccInvoiceReceivedDate ?? input.lastChargeIncurredDate
                    : input.lastChargeIncurredDate
                }
                onChange={(e) => {
                  const val = e.target.value
                  if (!val) return
                  onChange(
                    input.billingPartyType === 'nvocc'
                      ? { ...input, enabled: true, voccInvoiceReceivedDate: val }
                      : { ...input, enabled: true, lastChargeIncurredDate: val },
                  )
                }}
                className="num-tabular mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>

            <label className="block text-[11px]">
              <span className="font-medium text-zinc-600">
                {locale === 'zh' ? '账单签发日 (Invoice Date)' : 'Invoice Issue Date'}
              </span>
              <input
                type="date"
                value={input.invoiceIssueDate}
                onChange={(e) => {
                  if (!e.target.value) return
                  onChange({ ...input, enabled: true, invoiceIssueDate: e.target.value })
                }}
                className="num-tabular mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>

            <label className="block text-[11px]">
              <span className="font-medium text-zinc-600">
                {locale === 'zh' ? '账单异议申诉期 (天)' : 'Dispute Window (Days)'}
              </span>
              <input
                type="number"
                min={0}
                max={180}
                value={input.disputeWindowDays}
                onChange={(e) =>
                  onChange({
                    ...input,
                    enabled: true,
                    disputeWindowDays: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="num-tabular mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
              />
            </label>
          </div>

          {/* 6 Mandatory § 541.6 Elements Checklist */}
          <div className="rounded-md border border-zinc-200 bg-zinc-50/70 p-3">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-zinc-800">
                {locale === 'zh'
                  ? '46 CFR § 541.6 法定账单必填要件核对（取消勾选即标记账单缺失该要件）'
                  : '46 CFR § 541.6 Mandatory Invoice Elements (Uncheck any element omitted on the carrier invoice)'}
              </span>
              <span className="num-tabular font-mono text-zinc-500">
                {FMC_ELEMENT_SPECS.length - report.missingElements.length}/{FMC_ELEMENT_SPECS.length}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {FMC_ELEMENT_SPECS.map((spec) => {
                const checked = input.elements[spec.key]
                return (
                  <label
                    key={spec.key}
                    className={`flex cursor-pointer items-start gap-2 rounded border px-2.5 py-2 text-[11px] transition ${
                      checked
                        ? 'border-zinc-200 bg-white text-zinc-700'
                        : 'border-red-200 bg-red-50/60 text-red-900'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        onChange({
                          ...input,
                          enabled: true,
                          elements: {
                            ...input.elements,
                            [spec.key]: e.target.checked,
                          },
                        })
                      }
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-zinc-300 accent-zinc-900"
                    />
                    <span className="leading-snug">
                      <span className="mr-1.5 font-mono text-[10px] font-semibold text-zinc-500">
                        {spec.citation}
                      </span>
                      {locale === 'zh' ? spec.labelZh : spec.labelEn}
                    </span>
                  </label>
                )
              })}
            </div>
          </div>

          {/* Verdict Banner + Itemized Statutory Findings */}
          <div className={`rounded-md border px-3.5 py-3 text-xs ${verdictBanner.cls}`}>
            <div className="flex items-start gap-2">
              <div className="mt-0.5">{verdictBanner.icon}</div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="font-semibold">{verdictBanner.title}</p>
                {report.findings.length > 0 && (
                  <ul className="space-y-1.5 text-[11px] leading-relaxed">
                    {report.findings.map((f) => (
                      <li key={f.id} className="rounded border border-black/10 bg-white/75 px-2.5 py-1.5 text-zinc-800">
                        <span className="mr-1.5 font-mono text-[10px] font-semibold text-zinc-600">
                          [{f.citation}]
                        </span>
                        <span className="font-semibold text-zinc-950">
                          {locale === 'zh' ? f.titleZh : f.titleEn}
                        </span>
                        <p className="mt-0.5 text-zinc-600">
                          {locale === 'zh' ? f.detailZh : f.detailEn}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
