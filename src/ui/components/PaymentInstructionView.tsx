import { useState } from 'react'
import { Building2, Check, Copy, Download, Printer, ShieldCheck, X } from 'lucide-react'
import {
  serializeGlVoucherToCsv,
  type AccountingStandardId,
  type GlAccountingVoucher,
} from '@/domain/accounting/glVoucherExporter'
import {
  buildPaymentInstructionText,
  type PaymentAuthorizationSummary,
} from '@/domain/audit/paymentInstruction'
import { formatMoney } from '@/domain/primitives/money'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { Locale } from '../i18n'

const BANK_NOTE_STORAGE_KEY = 'freightlint:treasury-bank-note:v1'

function loadBankNote(): string {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? (window.localStorage.getItem(BANK_NOTE_STORAGE_KEY) ?? '')
      : ''
  } catch {
    return ''
  }
}

interface PaymentInstructionViewProps {
  locale: Locale
  summary: PaymentAuthorizationSummary
  glVoucher?: GlAccountingVoucher
  glStandard?: AccountingStandardId
  onChangeGlStandard?: (std: AccountingStandardId) => void
  payerCompany?: string
  wireFeeInput: string
  onChangeWireFeeInput: (val: string) => void
}

export function PaymentInstructionView({
  locale,
  summary,
  glVoucher,
  glStandard = 'CAS_CN',
  onChangeGlStandard,
  payerCompany,
  wireFeeInput,
  onChangeWireFeeInput,
}: PaymentInstructionViewProps) {
  const isZh = locale === 'zh'
  const ccy = summary.settlementCurrency
  const [bankNote, setBankNote] = useState<string>(() => loadBankNote())
  const [copied, setCopied] = useState(false)
  const todayIso = new Date().toISOString().slice(0, 10)

  const handleBankNoteChange = (val: string) => {
    setBankNote(val)
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(BANK_NOTE_STORAGE_KEY, val)
      }
    } catch {
      // ignore storage failures
    }
  }

  const handleCopy = async () => {
    const text = buildPaymentInstructionText(summary, {
      payerCompany,
      bankAccountNote: bankNote,
      locale,
    })
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard unavailable
    }
  }

  const handleDownloadGlCsv = () => {
    if (!glVoucher) return
    const csv = serializeGlVoucherToCsv(glVoucher, locale)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    triggerLocalDownload(
      blob,
      `freightlint-gl-voucher-${glVoucher.standard.toLowerCase()}-${glVoucher.voucherDate}.csv`,
    )
  }

  return (
    <div className="space-y-3">
      {/* Editable Controls (hidden on print) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-zinc-600">
            <span className="text-[11px] font-medium">
              {isZh ? `单笔外币电汇费 (${ccy})` : `Foreign Wire Fee (${ccy})`}
            </span>
            <input
              type="number"
              min={0}
              step="10"
              value={wireFeeInput}
              onChange={(e) => onChangeWireFeeInput(e.target.value)}
              className="num-tabular w-20 rounded border border-zinc-200 bg-white px-2 py-1 font-mono text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-zinc-600">
            <span className="text-[11px] font-medium">
              {isZh ? '收款行 / SWIFT / 账号' : 'Beneficiary Bank / SWIFT'}
            </span>
            <input
              type="text"
              value={bankNote}
              onChange={(e) => handleBankNoteChange(e.target.value)}
              placeholder={
                isZh ? '可选：如 HSBC HK / SWIFT HSBCHKHHHKH' : 'Optional: Bank / SWIFT / Account'
              }
              className="w-56 rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copied
            ? isZh
              ? '已复制付汇指令'
              : 'Copied Wire Memo'
            : isZh
              ? '复制 OA / 财务付汇文本'
              : 'Copy Treasury Memo'}
        </button>
      </div>

      {/* Printable Institutional A4 Treasury Payment Slip */}
      <article className="print-sheet rounded-lg border border-zinc-300 bg-white p-6 text-zinc-900 print:border-0 print:p-0">
        <div className="border-b-2 border-zinc-950 pb-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                TREASURY MULTI-CURRENCY WIRE AUTHORIZATION · FREIGHTLINT
              </p>
              <h2 className="mt-1 text-base font-bold tracking-tight text-zinc-950">
                {isZh
                  ? summary.scope === 'soa'
                    ? '月结物流运费多币种合并付汇核准单'
                    : '国际物流运费多币种付汇核准单'
                  : summary.scope === 'soa'
                    ? 'Monthly SOA Consolidated Multi-Currency Wire Authorization'
                    : 'Multi-Currency Freight Wire Payment Authorization'}
              </h2>
            </div>
            <div className="text-right text-xs text-zinc-600">
              <p className="font-semibold text-zinc-950">
                {payerCompany?.trim() || (isZh ? '本司财务资金部' : 'Corporate Treasury')}
              </p>
              <p>
                {isZh ? '制单日期：' : 'Date: '}
                {todayIso}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 rounded bg-zinc-50 px-3 py-2 text-xs sm:grid-cols-2">
            <div>
              <span className="text-zinc-500">{isZh ? '收款单位：' : 'Beneficiary: '}</span>
              <strong className="text-zinc-950">{summary.beneficiaryName}</strong>
            </div>
            <div>
              <span className="text-zinc-500">
                {isZh ? `涵盖提单 (${summary.shipmentRefs.length} 票)：` : `Ref(s) (${summary.shipmentRefs.length}): `}
              </span>
              <span className="font-mono text-zinc-800">{summary.shipmentRefs.join(', ')}</span>
            </div>
            {bankNote.trim() && (
              <div className="sm:col-span-2">
                <span className="text-zinc-500">
                  {isZh ? '收款银行 / 账号：' : 'Bank / SWIFT: '}
                </span>
                <span className="font-mono text-zinc-800">{bankNote.trim()}</span>
              </div>
            )}
          </div>
        </div>

        {/* 3-Column Financial Totals */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded border border-zinc-200 p-3">
            <p className="text-[10px] text-zinc-500">
              {isZh ? `审定核准应付总额 (${ccy})` : `Approved Payable (${ccy})`}
            </p>
            <p className="num-tabular mt-1 text-lg font-bold text-zinc-950">
              {formatMoney(summary.totalApprovedPayableMinor, ccy)}
            </p>
            <p className="num-tabular text-[10px] text-zinc-500">
              {isZh ? '已扣除审计核减 ' : 'After deductions −'}
              {formatMoney(summary.totalAuditDeductionMinor, ccy)}
            </p>
          </div>
          <div className="rounded border border-zinc-200 p-3">
            <p className="text-[10px] text-zinc-500">
              {isZh ? '直付规避货代隐性汇差' : 'Gross FX Markup Avoided'}
            </p>
            <p className="num-tabular mt-1 text-lg font-bold text-emerald-700">
              {formatMoney(summary.totalGrossFxMarkupSavedMinor, ccy)}
            </p>
            <p className="num-tabular text-[10px] text-zinc-500">
              {isZh ? '预估外币电汇费 ' : 'Est. SWIFT fees '}
              {formatMoney(summary.totalEstimatedWireFeesMinor, ccy)}
            </p>
          </div>
          <div className="rounded border border-emerald-200 bg-emerald-50/40 p-3">
            <p className="text-[10px] font-medium text-emerald-800">
              {isZh ? '多币种直付净省汇损' : 'Net Direct-Wire FX Savings'}
            </p>
            <p className="num-tabular mt-1 text-lg font-bold text-emerald-900">
              {formatMoney(summary.netDirectWireSavingsMinor, ccy)}
            </p>
            <p className="text-[10px] text-emerald-800">
              {summary.netDirectWireSavingsMinor > 0
                ? isZh
                  ? '建议按下方分币种原币直付'
                  : 'Direct foreign wire recommended'
                : isZh
                  ? '按本币单笔结算更经济'
                  : 'Local single-currency settlement optimal'}
            </p>
          </div>
        </div>

        {/* Per-Currency Bank Wire Schedule */}
        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
            {isZh ? '分币种银行付汇明细表' : 'Per-Currency Bank Wire Schedule'}
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-300 bg-zinc-50 text-left text-[10px] font-semibold uppercase text-zinc-600">
                  <th className="px-2.5 py-2">{isZh ? '付汇币种' : 'Wire CCY'}</th>
                  <th className="px-2.5 py-2 text-right">{isZh ? '明细行' : 'Lines'}</th>
                  <th className="px-2.5 py-2 text-right">{isZh ? '核准原币付汇额' : 'Approved Wire'}</th>
                  <th className="px-2.5 py-2 text-right">{isZh ? `折合本币 (${ccy})` : `Eq. (${ccy})`}</th>
                  <th className="px-2.5 py-2 text-right">{isZh ? '账单/基准汇率' : 'Billed / Bench FX'}</th>
                  <th className="px-2.5 py-2 text-right">{isZh ? '规避汇差' : 'FX Saved'}</th>
                  <th className="px-2.5 py-2">{isZh ? '财务付汇建议' : 'Treasury Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {summary.wires.map((w) => (
                  <tr key={w.currency}>
                    <td className="px-2.5 py-2 font-mono font-bold text-zinc-950">{w.currency}</td>
                    <td className="num-tabular px-2.5 py-2 text-right text-zinc-600">
                      {w.lineCount}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2 text-right font-semibold text-zinc-950">
                      {formatMoney(w.wirePayableMinor, w.currency)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2 text-right text-zinc-700">
                      {formatMoney(w.settlementPayableMinor, ccy)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2 text-right font-mono text-[11px] text-zinc-600">
                      {w.currency === ccy ? '1.00' : `${w.weightedBilledFxRate} / ${w.benchmarkFxRate}`}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2.5 py-2 text-right font-medium text-emerald-700">
                      {w.fxMarkupSavedMinor > 0 ? formatMoney(w.fxMarkupSavedMinor, ccy) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          w.recommendation === 'wire_direct'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {w.recommendation === 'wire_direct'
                          ? w.currency === ccy
                            ? isZh
                              ? '本币直付'
                              : 'LOCAL WIRE'
                            : isZh
                              ? '原币直付（省汇损）'
                              : 'WIRE DIRECT'
                          : isZh
                            ? '并入本币付（免电汇费）'
                            : 'SETTLE LOCAL'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Double-Entry ERP GL Accounting Voucher Preview (CAS / IFRS) */}
        {glVoucher && glVoucher.lines.length > 0 && (
          <div className="mt-5 border-t border-zinc-200 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-900">
                  {isZh
                    ? '财务总账会计凭证分录 (借贷平衡)'
                    : 'Double-Entry ERP GL Journal Voucher'}
                </h3>
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                  {glVoucher.isBalanced
                    ? isZh
                      ? '借贷平 ✓'
                      : 'BALANCED ✓'
                    : 'UNBALANCED'}
                </span>
              </div>

              <div className="no-print flex flex-wrap items-center gap-1.5">
                {onChangeGlStandard && (
                  <select
                    value={glStandard}
                    onChange={(e) => onChangeGlStandard(e.target.value as AccountingStandardId)}
                    className="rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-800"
                  >
                    <option value="CAS_CN">
                      {isZh ? '中国准则 CAS (金蝶/用友)' : 'China CAS (Kingdee/Yonyou)'}
                    </option>
                    <option value="IFRS_GAAP">
                      {isZh ? '国际准则 IFRS / US GAAP (SAP/Xero)' : 'IFRS / US GAAP (SAP/Xero)'}
                    </option>
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleDownloadGlCsv}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100"
                >
                  <Download className="h-3 w-3 text-zinc-500" />
                  {isZh ? '导出 ERP 凭证 CSV' : 'Export GL CSV'}
                </button>
              </div>
            </div>

            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-zinc-300 bg-zinc-50 text-left text-[10px] font-semibold uppercase text-zinc-600">
                    <th className="px-2 py-1.5">{isZh ? '借/贷' : 'Dr/Cr'}</th>
                    <th className="px-2 py-1.5">{isZh ? '科目代码' : 'Acct Code'}</th>
                    <th className="px-2 py-1.5">{isZh ? '会计科目名称' : 'Account Name'}</th>
                    <th className="px-2 py-1.5 text-right">{isZh ? '借方 (Debit)' : 'Debit'}</th>
                    <th className="px-2 py-1.5 text-right">{isZh ? '贷方 (Credit)' : 'Credit'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {glVoucher.lines.map((l) => (
                    <tr key={l.lineNo}>
                      <td className="px-2 py-1.5 font-mono font-bold text-zinc-700">
                        {l.direction === 'DR' ? (isZh ? '借 DR' : 'DR') : isZh ? '贷 CR' : 'CR'}
                      </td>
                      <td className="px-2 py-1.5 font-mono text-zinc-600">{l.accountCode}</td>
                      <td className="px-2 py-1.5 text-zinc-900">
                        {isZh ? l.accountNameZh : l.accountNameEn}
                      </td>
                      <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-900">
                        {l.debitMinor > 0 ? formatMoney(l.debitMinor, glVoucher.currency) : '—'}
                      </td>
                      <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-900">
                        {l.creditMinor > 0 ? formatMoney(l.creditMinor, glVoucher.currency) : '—'}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-zinc-300 bg-zinc-50 font-semibold">
                    <td colSpan={3} className="px-2 py-1.5 text-zinc-700">
                      {isZh ? '借贷合计' : 'Total'}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-950">
                      {formatMoney(glVoucher.totalDebitMinor, glVoucher.currency)}
                    </td>
                    <td className="num-tabular whitespace-nowrap px-2 py-1.5 text-right font-mono text-zinc-950">
                      {formatMoney(glVoucher.totalCreditMinor, glVoucher.currency)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Treasury Sign-off Grid */}
        <div className="mt-6 grid grid-cols-3 gap-4 border-t border-zinc-200 pt-4 text-[11px] text-zinc-600">
          <div>
            <p className="font-medium text-zinc-900">
              {isZh ? '物流审单 / 制单人：' : 'Audited / Prepared By:'}
            </p>
            <div className="mt-6 border-b border-zinc-300" />
          </div>
          <div>
            <p className="font-medium text-zinc-900">
              {isZh ? '财务复核 / 经理：' : 'Finance Manager Approval:'}
            </p>
            <div className="mt-6 border-b border-zinc-300" />
          </div>
          <div>
            <p className="font-medium text-zinc-900">
              {isZh ? '资金出纳 / 放款日：' : 'Treasury Execution / Date:'}
            </p>
            <div className="mt-6 border-b border-zinc-300" />
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-2.5 text-[10px] text-zinc-400">
          <span>FreightLint Local-First Treasury Settlement · Zero Data Uploaded</span>
          <span className="inline-flex items-center gap-1 font-mono text-zinc-600">
            <ShieldCheck className="h-3 w-3" />
            SHA-256: {summary.evidenceStamp.shortCode}
          </span>
        </div>
      </article>
    </div>
  )
}

interface SoaPaymentModalProps {
  locale: Locale
  summary: PaymentAuthorizationSummary
  glVoucher?: GlAccountingVoucher
  glStandard?: AccountingStandardId
  onChangeGlStandard?: (std: AccountingStandardId) => void
  wireFeeInput: string
  onChangeWireFeeInput: (val: string) => void
  onClose: () => void
}

export function SoaPaymentInstructionModal({
  locale,
  summary,
  glVoucher,
  glStandard,
  onChangeGlStandard,
  wireFeeInput,
  onChangeWireFeeInput,
  onClose,
}: SoaPaymentModalProps) {
  const isZh = locale === 'zh'
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="soa-payment-title"
    >
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-5 py-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-zinc-700" />
            <h2 id="soa-payment-title" className="text-sm font-semibold text-zinc-950">
              {isZh
                ? '月结 SOA 多币种合并付汇核准单 (A4 打印版)'
                : 'Monthly SOA Consolidated Multi-Currency Wire Authorization (A4)'}
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Printer className="h-3.5 w-3.5" />
              {isZh ? '打印 / 另存 PDF' : 'Print / Save PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <PaymentInstructionView
            locale={locale}
            summary={summary}
            glVoucher={glVoucher}
            glStandard={glStandard}
            onChangeGlStandard={onChangeGlStandard}
            wireFeeInput={wireFeeInput}
            onChangeWireFeeInput={onChangeWireFeeInput}
          />
        </div>
      </div>
    </div>
  )
}
