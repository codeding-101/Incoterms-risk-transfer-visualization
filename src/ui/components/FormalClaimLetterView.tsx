import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { computeCurrencyBreakdown } from '@/domain/audit/currencyBreakdown'
import type { DDCalculationResult } from '@/domain/dd/ddCalculator'
import { getDisputeReasonMeta } from '@/domain/dd/ddTemplates'
import { formatMoney } from '@/domain/primitives/money'
import type { ExportLanguage } from '@/exporters/disputeSheet'

interface FormalClaimLetterViewProps {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  ddResult?: DDCalculationResult | null
  includeDD: boolean
  language: ExportLanguage
  companyName: string
  contactName: string
}

export function FormalClaimLetterView({
  shipment,
  billItems,
  report,
  ddResult,
  includeDD,
  language,
  companyName,
  contactName,
}: FormalClaimLetterViewProps) {
  const isEn = language === 'en'
  const isBi = language === 'bilingual'
  const ccy = report.settlementCurrency
  const today = new Date().toISOString().slice(0, 10)
  const currencySplit = computeCurrencyBreakdown(shipment, billItems, report)
  const showCurrencySplit =
    currencySplit.isMultiCurrency || currencySplit.totalFxMarkupLossMinor > 0

  const disputedLines = report.lineSummaries.filter(
    (l) => l.hardDisputedMinor > 0 || l.advisoryDisputedMinor > 0 || l.findings.length > 0,
  )

  const transportDesc =
    shipment.transportMode === 'LCL'
      ? `LCL ${shipment.volumeCbm ?? 1} CBM / ${shipment.blCount} B/L`
      : shipment.transportMode === 'AIR'
        ? `AIR ${shipment.actualGrossWeightKg ?? '?'} KG / ${shipment.blCount} AWB`
        : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} B/L`

  const uniqueExcused = ddResult
    ? Array.from(
        new Map(
          ddResult.days
            .filter((d) => d.status === 'disputed_excused')
            .map((d) => [d.date, d]),
        ).values(),
      )
    : []

  return (
    <article className="rounded-xl border border-slate-300 bg-white p-6 text-slate-900 shadow-2xs print:border-0 print:p-0 print:shadow-none">
      {/* Letterhead & Title */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-teal-700">
            {companyName.trim() || (isEn ? 'FREIGHT AUDIT & FINANCE CONTROL' : '国际物流账单核查与财务结算')}
          </p>
          <h3 className="mt-1 text-lg font-extrabold tracking-tight text-slate-950">
            {isEn
              ? 'FREIGHT INVOICE DISPUTE & CREDIT NOTE REQUEST'
              : isBi
                ? '国际物流费用核减异议与 Credit Note 确认函 / FREIGHT DISPUTE & CREDIT NOTE REQUEST'
                : '国际物流费用核减异议与 Credit Note 确认函'}
          </h3>
        </div>
        <div className="text-right font-mono text-xs text-slate-600">
          <p className="font-bold text-slate-900">
            {isEn ? 'Date:' : '日期：'} {today}
          </p>
          <p className="mt-0.5">
            {isEn ? 'Ref / B/L:' : '业务单号：'} {shipment.shipmentRef || 'N/A'}
          </p>
        </div>
      </header>

      {/* Metadata Grid */}
      <section className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs sm:grid-cols-4">
        <div>
          <span className="text-[10px] font-semibold uppercase text-slate-500">
            {isEn ? 'Counterparty / Forwarder' : '对账方 / 货代'}
          </span>
          <p className="font-bold text-slate-900">{shipment.forwarderName || '—'}</p>
        </div>
        <div>
          <span className="text-[10px] font-semibold uppercase text-slate-500">
            {isEn ? 'Incoterms 2020' : '贸易术语 / 角色'}
          </span>
          <p className="font-bold text-slate-900">
            {shipment.incoterm} ({shipment.userRole === 'seller' ? (isEn ? 'Seller' : '卖方') : isEn ? 'Buyer' : '买方'})
          </p>
        </div>
        <div>
          <span className="text-[10px] font-semibold uppercase text-slate-500">
            {isEn ? 'Shipment Spec' : '发运形态与单量'}
          </span>
          <p className="font-bold text-slate-900">{transportDesc}</p>
        </div>
        <div>
          <span className="text-[10px] font-semibold uppercase text-slate-500">
            {isEn ? 'Prepared By' : '我方经办人'}
          </span>
          <p className="font-bold text-slate-900">{contactName.trim() || '—'}</p>
        </div>
      </section>

      {/* Financial Reconciliation Box */}
      <section className="mt-4 grid grid-cols-3 gap-3 text-xs">
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">
            {isEn ? 'Original Debit Note Total' : isBi ? '账单实列总额 / Invoiced' : '账单实列总额'}
          </p>
          <p className="num-tabular mt-1 text-base font-extrabold text-slate-900">
            {formatMoney(report.totalBilledMinor, ccy)}
          </p>
        </div>
        <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3">
          <p className="text-[11px] font-semibold text-rose-700">
            {isEn
              ? 'Requested Credit Note Reduction'
              : isBi
                ? '主张核减 / Credit Requested'
                : '本次主张核减 (Credit Note)'}
          </p>
          <p className="num-tabular mt-1 text-base font-extrabold text-rose-700">
            −{formatMoney(report.totalHardDisputedMinor, ccy)}
          </p>
        </div>
        <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-3">
          <p className="text-[11px] font-semibold text-teal-800">
            {isEn
              ? 'Net Approved Payable'
              : isBi
                ? '核定净应付 / Approved Payable'
                : '核定净应付金额'}
          </p>
          <p className="num-tabular mt-1 text-base font-extrabold text-teal-900">
            {formatMoney(report.auditedPayableMinor, ccy)}
          </p>
        </div>
      </section>

      {/* Itemized Discrepancy Schedule */}
      <section className="mt-5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
          {isEn
            ? `1. Itemized Discrepancy Schedule (${disputedLines.length} line(s))`
            : isBi
              ? `一、逐项核减异议明细 / Itemized Discrepancies (${disputedLines.length})`
              : `一、逐项核减异议明细（共 ${disputedLines.length} 项）`}
        </h4>
        {disputedLines.length === 0 ? (
          <p className="mt-2 rounded border border-slate-200 px-3 py-2 text-xs text-slate-500">
            {isEn ? 'No disputed items selected.' : '当前未勾选任何异议费用行。'}
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full border-collapse border border-slate-200 text-left text-[11px]">
              <thead className="bg-slate-900 text-white">
                <tr>
                  <th className="w-8 border border-slate-700 px-2 py-1.5 text-center">#</th>
                  <th className="border border-slate-700 px-2.5 py-1.5">
                    {isEn ? 'Charge Item' : '费用项目'}
                  </th>
                  <th className="border border-slate-700 px-2 py-1.5 text-right">
                    {isEn ? `Invoiced (${ccy})` : `实收 (${ccy})`}
                  </th>
                  <th className="border border-slate-700 px-2 py-1.5 text-right">
                    {isEn ? `Disputed (${ccy})` : `核减 (${ccy})`}
                  </th>
                  <th className="border border-slate-700 px-2 py-1.5 text-right">
                    {isEn ? `Approved (${ccy})` : `核定应付 (${ccy})`}
                  </th>
                  <th className="border border-slate-700 px-2.5 py-1.5">
                    {isEn ? 'Deterministic Audit Rule & Basis' : '核查规则与异议依据'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {disputedLines.map((line, idx) => (
                  <tr key={line.lineItemId} className="align-top odd:bg-white even:bg-slate-50/50">
                    <td className="num-tabular border border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 font-bold text-slate-900">
                      {line.rawName}
                    </td>
                    <td className="num-tabular whitespace-nowrap border border-slate-200 px-2 py-1.5 text-right">
                      {formatMoney(line.billedSettlementMinor, ccy)}
                    </td>
                    <td className="num-tabular whitespace-nowrap border border-slate-200 px-2 py-1.5 text-right font-bold text-rose-700">
                      {line.hardDisputedMinor > 0
                        ? `−${formatMoney(line.hardDisputedMinor, ccy)}`
                        : line.advisoryDisputedMinor > 0
                          ? `~${formatMoney(line.advisoryDisputedMinor, ccy)}`
                          : '—'}
                    </td>
                    <td className="num-tabular whitespace-nowrap border border-slate-200 px-2 py-1.5 text-right font-bold text-teal-800">
                      {formatMoney(line.auditedPayableMinor, ccy)}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 leading-relaxed text-slate-700">
                      {line.findings.map((f) => (
                        <div key={f.id} className="mb-1 last:mb-0">
                          <span className="font-mono text-[10px] font-bold text-slate-500">
                            [{f.ruleId}]
                          </span>{' '}
                          <span className="font-semibold text-slate-900">
                            {isEn ? f.titleEn : isBi ? `${f.titleZh} / ${f.titleEn}` : f.titleZh}
                          </span>
                          <div className="text-[10px] text-slate-600">
                            {isEn ? f.detailEn : f.detailZh}
                          </div>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Split-Currency Settlement Table */}
      {showCurrencySplit && (
        <section className="mt-4">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            {isEn
              ? '2. Split-Currency Settlement & FX Reconciliation'
              : isBi
                ? '二、分币种付款与汇差拆解 / Split-Currency Settlement'
                : '二、分币种原币直付与汇差拆解'}
          </h4>
          <table className="mt-1.5 w-full border-collapse border border-slate-200 text-left text-[11px]">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="border border-slate-200 px-2.5 py-1">{isEn ? 'Currency' : '原币种'}</th>
                <th className="border border-slate-200 px-2 py-1 text-right">{isEn ? 'Orig Billed' : '原币实收'}</th>
                <th className="border border-slate-200 px-2 py-1 text-right">{isEn ? 'Suggested Direct Wire' : '建议原币直付'}</th>
                <th className="border border-slate-200 px-2 py-1 text-right">{isEn ? 'Billed vs Ref FX' : '账单均汇 / 基准'}</th>
                <th className="border border-slate-200 px-2 py-1 text-right">{isEn ? `FX Markup (${ccy})` : `隐性汇差 (${ccy})`}</th>
                <th className="border border-slate-200 px-2 py-1 text-right">{isEn ? `Audited (${ccy})` : `折合应付 (${ccy})`}</th>
              </tr>
            </thead>
            <tbody>
              {currencySplit.rows.map((r) => (
                <tr key={r.currency} className="num-tabular">
                  <td className="border border-slate-200 px-2.5 py-1 font-mono font-bold">{r.currency}</td>
                  <td className="border border-slate-200 px-2 py-1 text-right">{formatMoney(r.originalBilledMinor, r.currency)}</td>
                  <td className="border border-slate-200 px-2 py-1 text-right font-bold text-teal-800">
                    {formatMoney(r.suggestedOriginalPayableMinor, r.currency)}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-right font-mono text-slate-600">
                    {r.weightedBilledFxRate} / {r.benchmarkFxRate}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-right font-bold text-rose-700">
                    {r.fxMarkupLossMinor > 0 ? formatMoney(r.fxMarkupLossMinor, ccy) : '—'}
                  </td>
                  <td className="border border-slate-200 px-2 py-1 text-right font-semibold">
                    {formatMoney(r.settlementPayableMinor, ccy)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Optional D&D Schedule */}
      {includeDD && ddResult && (
        <section className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
          <h4 className="font-bold text-slate-900">
            {isEn
              ? 'Demurrage & Detention (D&D) Verification Summary'
              : '滞港滞箱费 (D&D) 逐日核查结果'}
          </h4>
          <p className="num-tabular mt-1 text-[11px] text-slate-700">
            {isEn ? 'Strict Tariff:' : '船东规则实算：'}{' '}
            <strong>{formatMoney(ddResult.strictTotalMinor, ddResult.currency)}</strong> ·{' '}
            {isEn ? 'Audited Payable:' : '剔除抗辩日应付：'}{' '}
            <strong className="text-teal-800">{formatMoney(ddResult.auditedTotalMinor, ddResult.currency)}</strong>
            {ddResult.overchargeVsBilledMinor !== undefined && ddResult.overchargeVsBilledMinor > 0 && (
              <>
                {' '}· {isEn ? 'Recoverable D&D:' : '可核减 D&D：'}{' '}
                <strong className="text-rose-700">
                  {formatMoney(ddResult.overchargeVsBilledMinor, ddResult.currency)}
                </strong>
              </>
            )}
          </p>
          {uniqueExcused.length > 0 && (
            <p className="mt-1 text-[11px] text-slate-600">
              {isEn ? 'Excusable Dates: ' : '免责抗辩日：'}
              {uniqueExcused
                .map((d) => {
                  const meta = d.disputeReason ? getDisputeReasonMeta(d.disputeReason) : null
                  return `${d.date} (${meta ? (isEn ? meta.labelEn : meta.labelZh) : 'Excused'})`
                })
                .join('；')}
            </p>
          )}
        </section>
      )}

      {/* Dual Signature & Confirmation Footer */}
      <footer className="mt-6 grid grid-cols-2 gap-6 border-t border-slate-200 pt-4 text-xs">
        <div className="space-y-6">
          <p className="font-bold text-slate-800">
            {isEn
              ? 'Shipper / Importer Finance Approval'
              : isBi
                ? '货主 / 财务复核签章 (Shipper / Importer)'
                : '我方财务 / 物流复核签章'}
          </p>
          <div className="border-b border-dashed border-slate-400 pt-4" />
          <p className="text-[10px] text-slate-500">
            {isEn ? 'Authorized Signature & Date' : '经办/审核签字与日期'}
          </p>
        </div>
        <div className="space-y-6">
          <p className="font-bold text-slate-800">
            {isEn
              ? 'Forwarder / Carrier Credit Note Confirmation'
              : isBi
                ? '货代 / 船代 Credit Note 确认签章 (Forwarder)'
                : '对账方核减确认与 Credit Note 签章'}
          </p>
          <div className="border-b border-dashed border-slate-400 pt-4" />
          <p className="text-[10px] text-slate-500">
            {isEn ? 'Revised Debit Note / Credit Note Ref & Stamp' : '更正账单号 / Credit Note 编号及公章'}
          </p>
        </div>
      </footer>

      <p className="mt-4 text-[10px] text-slate-400">
        {isEn
          ? 'Generated 100% locally by FreightLint (Zero-Server Deterministic Audit Engine). Settlement remains subject to executed freight agreements and B/L terms.'
          : '本确认函由 FreightLint 纯本地确定性审计引擎生成（零数据上传）。金额依据录入数据与参考规则自动核算，正式结算请以合同与提单约定为准。'}
      </p>
    </article>
  )
}
