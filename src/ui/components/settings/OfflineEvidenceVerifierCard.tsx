import { useState } from 'react'
import { SearchCheck, ShieldCheck } from 'lucide-react'
import type { RulesPack } from '@/rules'
import type { CustomPolicyRule } from '@/domain/audit/types'
import { computeSpendIntelligence } from '@/domain/analytics/spendIntelligence'
import {
  verifyEvidenceCodeOffline,
  type EvidenceVerificationResult,
} from '@/domain/primitives/evidenceVerifier'
import { formatMoney } from '@/domain/primitives/money'
import { computeLedgerAnalytics, listLedgerRecords } from '@/storage/auditLedger'
import type { Locale } from '../../i18n'

interface OfflineEvidenceVerifierCardProps {
  locale: Locale
  activeRulesPack: RulesPack
  customPolicies: CustomPolicyRule[]
}

export function OfflineEvidenceVerifierCard({
  locale,
  activeRulesPack,
  customPolicies,
}: OfflineEvidenceVerifierCardProps) {
  const [verifyCodeInput, setVerifyCodeInput] = useState('')
  const [verifyResult, setVerifyResult] = useState<EvidenceVerificationResult | null>(null)

  const handleVerifyEvidenceStamp = async () => {
    const records = await listLedgerRecords().catch(() => [])
    const analytics = computeLedgerAnalytics(records)
    const spendIntel = computeSpendIntelligence(records, analytics.forwarderStats, activeRulesPack)
    const result = verifyEvidenceCodeOffline(verifyCodeInput, records, {
      rulesPack: activeRulesPack,
      customPolicies,
      cfoReportShortCode: spendIntel.evidenceStamp.shortCode,
    })
    setVerifyResult(result)
  }

  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
          <SearchCheck className="h-4 w-4 text-zinc-500" />
          {locale === 'zh'
            ? '离线 SHA-256 存证核验器（验真打印版 A4 核减函 / CFO 报告）'
            : 'Offline SHA-256 Evidence Verifier (Verify Printed A4 Claim & CFO Letters)'}
        </h3>
        <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
          FIPS 180-4 · 100% Local
        </span>
      </div>
      <p className="mt-1 text-[11px] text-zinc-500">
        {locale === 'zh'
          ? '输入纸质或 PDF 版 FreightLint A4 函件页脚印制的 16 位 SHA-256 存证码（如 2F59-E369-36DD-5975），即刻与本机 IndexedDB 台账比对验真，防止二次篡改。'
          : 'Paste the 16-char SHA-256 footer code from any printed FreightLint A4 letter to verify integrity against local IndexedDB ledger records offline.'}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={verifyCodeInput}
          onChange={(e) => setVerifyCodeInput(e.target.value)}
          placeholder="SHA-256: XXXX-XXXX-XXXX-XXXX"
          className="min-w-[240px] flex-1 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 font-mono text-xs uppercase text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void handleVerifyEvidenceStamp()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {locale === 'zh' ? '离线验真存证' : 'Verify Stamp'}
        </button>
      </div>

      {verifyResult && (
        <div
          className={`mt-2.5 rounded-md border px-3 py-2 text-xs ${
            !verifyResult.validFormat
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : verifyResult.matched
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {!verifyResult.validFormat ? (
            <span>
              {locale === 'zh'
                ? '请输入有效的 16 位十六进制 SHA-256 存证码（格式如 2F59-E369-36DD-5975）。'
                : 'Enter a valid 16-hex-character SHA-256 evidence code (e.g. 2F59-E369-36DD-5975).'}
            </span>
          ) : verifyResult.matched && verifyResult.match ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {locale === 'zh'
                  ? `✓ 存证验真通过 [${verifyResult.normalizedCode}] — 匹配单号：${verifyResult.match.shipmentRef} (${verifyResult.match.forwarderName})`
                  : `✓ VERIFIED [${verifyResult.normalizedCode}] — Matched: ${verifyResult.match.shipmentRef} (${verifyResult.match.forwarderName})`}
              </span>
              <span className="num-tabular font-mono text-[11px]">
                {locale === 'zh' ? '总额 ' : 'Billed '}
                {formatMoney(
                  verifyResult.match.totalBilledMinor,
                  verifyResult.match.settlementCurrency,
                )}{' '}
                / {locale === 'zh' ? '核减 ' : 'Disputed '}
                {formatMoney(
                  verifyResult.match.totalHardDisputedMinor,
                  verifyResult.match.settlementCurrency,
                )}
              </span>
            </div>
          ) : (
            <span>
              {locale === 'zh'
                ? `未在本机 ${verifyResult.checkedRecordCount} 条归档台账中匹配到存证码 [${verifyResult.normalizedCode}]：请确认对应单据已归档且明细未经篡改。`
                : `No match for [${verifyResult.normalizedCode}] across ${verifyResult.checkedRecordCount} local archived record(s). Confirm the record is archived and unmodified.`}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
