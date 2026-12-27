import { DEFAULT_RULES_PACK, type CurrencyCode, type RulesPack } from '@/rules'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { applyFindingDecisions, type FindingDecisionMap } from '@/domain/audit/resolution'
import type {
  BillLineItem,
  CustomPolicyRule,
  QuoteBaselineItem,
  ShipmentContext,
} from '@/domain/audit/types'
import { computeAuditEvidenceStamp } from './auditFingerprint'

export interface VerifiableLedgerRecord {
  id: string
  savedAt: string
  shipmentRef: string
  forwarderName: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  auditedPayableMinor: number
  findingDecisions?: FindingDecisionMap
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
}

export interface EvidenceVerificationMatch {
  recordId: string
  shipmentRef: string
  forwarderName: string
  savedAt: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  auditedPayableMinor: number
  matchKind: 'single_bill_claim' | 'cfo_executive_report'
}

export interface EvidenceVerificationResult {
  validFormat: boolean
  normalizedCode: string
  matched: boolean
  checkedRecordCount: number
  match: EvidenceVerificationMatch | null
}

/**
 * Normalizes any pasted FreightLint SHA-256 short code (e.g. `SHA-256: 2f59-e369-36dd-5975`
 * or `2f59e36936dd5975`) into canonical `XXXX-XXXX-XXXX-XXXX` uppercase form.
 */
export function normalizeEvidenceShortCode(raw: string): {
  validFormat: boolean
  normalizedCode: string
} {
  const cleaned = raw
    .trim()
    .replace(/^SHA-?256\s*:?\s*/i, '')
    .replace(/[^0-9a-fA-F]/g, '')
    .toUpperCase()

  if (cleaned.length < 16) {
    return { validFormat: false, normalizedCode: cleaned }
  }
  const hex16 = cleaned.slice(0, 16)
  return {
    validFormat: true,
    normalizedCode: `${hex16.slice(0, 4)}-${hex16.slice(4, 8)}-${hex16.slice(8, 12)}-${hex16.slice(12, 16)}`,
  }
}

/**
 * Re-computes the deterministic `single_bill_claim` SHA-256 stamp matching `FormalClaimLetterView`
 * for an archived ledger record (supporting both raw and auditor-resolved finding states).
 */
export function computeRecordClaimStamp(
  record: VerifiableLedgerRecord,
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
  customPolicies: CustomPolicyRule[] = [],
): string {
  const baseReport = runFreightAudit(
    {
      shipment: record.shipment,
      billItems: record.billItems,
      quoteItems: record.quoteItems,
      customPolicies,
    },
    { rulesPack },
  )
  const resolved = record.findingDecisions
    ? applyFindingDecisions(baseReport, record.findingDecisions)
    : null
  const effectiveReport = resolved ? resolved.effectiveReport : baseReport
  const waivedIds = resolved ? resolved.waivedFindings.map((w) => w.finding.id) : []

  return computeAuditEvidenceStamp({
    kind: 'single_bill_claim',
    shipmentRef: record.shipment.shipmentRef ?? '',
    incoterm: record.shipment.incoterm,
    settlementCurrency: effectiveReport.settlementCurrency,
    totalBilledMinor: effectiveReport.totalBilledMinor,
    totalHardDisputedMinor: effectiveReport.totalHardDisputedMinor,
    auditedPayableMinor: effectiveReport.auditedPayableMinor,
    findingIds: effectiveReport.findings.map((f) => f.id),
    waivedIds,
  }).shortCode
}

/**
 * Offline-verifies a printed FreightLint A4 Claim Letter or CFO Executive Report `SHA-256` code
 * against locally archived IndexedDB ledger records with zero backend dependency.
 */
export function verifyEvidenceCodeOffline(
  rawCode: string,
  records: VerifiableLedgerRecord[],
  options?: {
    rulesPack?: RulesPack
    customPolicies?: CustomPolicyRule[]
    cfoReportShortCode?: string
  },
): EvidenceVerificationResult {
  const { validFormat, normalizedCode } = normalizeEvidenceShortCode(rawCode)
  if (!validFormat) {
    return {
      validFormat: false,
      normalizedCode,
      matched: false,
      checkedRecordCount: records.length,
      match: null,
    }
  }

  const rulesPack = options?.rulesPack ?? DEFAULT_RULES_PACK
  const customPolicies = options?.customPolicies ?? []

  for (const rec of records) {
    const claimCodeWithPolicies = computeRecordClaimStamp(rec, rulesPack, customPolicies)
    const claimCodeBase =
      customPolicies.length > 0 ? computeRecordClaimStamp(rec, rulesPack, []) : null
    if (claimCodeWithPolicies === normalizedCode || claimCodeBase === normalizedCode) {
      return {
        validFormat: true,
        normalizedCode,
        matched: true,
        checkedRecordCount: records.length,
        match: {
          recordId: rec.id,
          shipmentRef: rec.shipmentRef,
          forwarderName: rec.forwarderName,
          savedAt: rec.savedAt,
          settlementCurrency: rec.settlementCurrency,
          totalBilledMinor: rec.totalBilledMinor,
          totalHardDisputedMinor: rec.totalHardDisputedMinor,
          auditedPayableMinor: rec.auditedPayableMinor,
          matchKind: 'single_bill_claim',
        },
      }
    }
  }

  if (options?.cfoReportShortCode && options.cfoReportShortCode.toUpperCase() === normalizedCode) {
    const latest = records[0]
    return {
      validFormat: true,
      normalizedCode,
      matched: true,
      checkedRecordCount: records.length,
      match: {
        recordId: 'cfo-executive-summary',
        shipmentRef: `${records.length} Archived Audits`,
        forwarderName: 'CFO Executive Report',
        savedAt: latest?.savedAt ?? new Date().toISOString(),
        settlementCurrency: latest?.settlementCurrency ?? 'CNY',
        totalBilledMinor: records.reduce((s, r) => s + r.totalBilledMinor, 0),
        totalHardDisputedMinor: records.reduce((s, r) => s + r.totalHardDisputedMinor, 0),
        auditedPayableMinor: records.reduce((s, r) => s + r.auditedPayableMinor, 0),
        matchKind: 'cfo_executive_report',
      },
    }
  }

  return {
    validFormat: true,
    normalizedCode,
    matched: false,
    checkedRecordCount: records.length,
    match: null,
  }
}
