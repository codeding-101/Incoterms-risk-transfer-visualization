import type { CurrencyCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { diffDays, parseIsoDate, type IsoDate } from '@/domain/primitives/isoDate'
import { CURRENCY_DECIMALS, formatMoney, fromMinor } from '@/domain/primitives/money'
import type { AccountingStandardId } from './glVoucherExporter'

export type AccrualDisputeStatus = 'pending' | 'disputing' | 'recovered' | 'settled'
export type AccrualAgingBucketId = '0_7d' | '8_30d' | 'over_30d'

/**
 * Structural subset of a saved ledger record so `src/domain/accounting/` stays 100% pure
 * with zero imports from browser storage or UI layers.
 */
export interface AccrualLedgerRecordInput {
  id: string
  savedAt: string
  shipmentRef: string
  forwarderName: string
  settlementCurrency: CurrencyCode
  totalBilledMinor: number
  totalHardDisputedMinor: number
  auditedPayableMinor: number
  disputeStatus?: AccrualDisputeStatus
  actualRecoveredMinor?: number
  creditNoteRef?: string
}

export interface AccrualOpenShipmentItem {
  id: string
  shipmentRef: string
  forwarderName: string
  savedDate: IsoDate
  ageDays: number
  agingBucket: AccrualAgingBucketId
  status: 'pending' | 'disputing'
  currency: CurrencyCode
  billedMinor: number
  disputedReserveMinor: number
  accrualPayableMinor: number
}

export interface AccrualCurrencySummary {
  currency: CurrencyCode
  totalRecords: number
  openCount: number
  closedCount: number
  openBilledMinor: number
  /** Conservative accrual baseline = sum of audited payable across all open (pending/disputing) bills. */
  openAccrualPayableMinor: number
  /** Contingent disputed reserve still under negotiation with forwarders. */
  openDisputedReserveMinor: number
  closedPayableMinor: number
  realizedRecoveryMinor: number
}

export interface AccrualForwarderBucket {
  forwarderName: string
  currency: CurrencyCode
  openCount: number
  overdueCount: number
  maxAgeDays: number
  openBilledMinor: number
  openAccrualPayableMinor: number
  openDisputedReserveMinor: number
  shipmentRefs: string[]
}

export interface AccrualGlLine {
  lineNo: number
  direction: 'DR' | 'CR'
  accountCode: string
  accountNameZh: string
  accountNameEn: string
  counterparty: string
  currency: CurrencyCode
  debitMinor: number
  creditMinor: number
  shipmentRefs: string[]
  summaryZh: string
  summaryEn: string
}

export interface MonthEndAccrualReport {
  periodLabel: string
  asOfDate: IsoDate
  standard: AccountingStandardId
  availablePeriods: string[]
  totalMatchedRecords: number
  openShipments: AccrualOpenShipmentItem[]
  agingCounts: Record<AccrualAgingBucketId, number>
  overdueCount: number
  currencySummaries: AccrualCurrencySummary[]
  forwarderBuckets: AccrualForwarderBucket[]
  glLines: AccrualGlLine[]
  isBalancedByCurrency: Record<string, boolean>
  evidenceStamp: AuditEvidenceStamp
}

const ACCRUAL_ACCOUNTS: Record<
  AccountingStandardId,
  {
    debitCode: string
    debitZh: string
    debitEn: string
    creditCode: string
    creditZh: string
    creditEn: string
  }
> = {
  CAS_CN: {
    debitCode: '6601.08',
    debitZh: '销售费用 — 月末暂估国际运杂费',
    debitEn: 'Selling Expense — Accrued Intl Freight (CAS)',
    creditCode: '2202.99',
    creditZh: '应付账款 — 暂估货代运费 (未闭环/异议中)',
    creditEn: 'Accounts Payable — Accrued Freight Liability',
  },
  IFRS_GAAP: {
    debitCode: '5110.90',
    debitZh: '运费成本 — 月末暂估国际运费 (IAS 37)',
    debitEn: 'Freight Expense — Month-End Unbilled/Open Accrual',
    creditCode: '2110.90',
    creditZh: '预提费用 — 应付未结货代运费负债',
    creditEn: 'Accrued Liabilities — Open Forwarder Freight Payable',
  },
}

function extractIsoDateSafe(raw: string, fallback: IsoDate): IsoDate {
  const candidate = raw.slice(0, 10)
  try {
    parseIsoDate(candidate)
    return candidate
  } catch {
    return fallback
  }
}

function resolveEffectiveStatus(rec: AccrualLedgerRecordInput): AccrualDisputeStatus {
  if (rec.disputeStatus) return rec.disputeStatus
  return rec.totalHardDisputedMinor > 0 ? 'pending' : 'settled'
}

function classifyAging(ageDays: number): AccrualAgingBucketId {
  if (ageDays > 30) return 'over_30d'
  if (ageDays > 7) return '8_30d'
  return '0_7d'
}

/**
 * Pure deterministic Month-End Freight Accrual, Disputed Reserve & Aging Engine.
 * Separates open liabilities (`pending` / `disputing`) from closed/settled shipments,
 * computes pure UTC aging buckets (`0–7d`, `8–30d`, `>30d`), and produces balanced
 * double-entry month-end accrual GL journal entries (`CAS_CN` / `IFRS_GAAP`).
 */
export function computeMonthEndAccrual(
  records: AccrualLedgerRecordInput[],
  options?: {
    period?: string // e.g. '2026-12' or 'all'
    asOfDate?: IsoDate
    standard?: AccountingStandardId
  },
): MonthEndAccrualReport {
  const asOfDate: IsoDate = options?.asOfDate ?? new Date().toISOString().slice(0, 10)
  const standard: AccountingStandardId = options?.standard ?? 'CAS_CN'
  const requestedPeriod = options?.period?.trim()
  const filterPeriod =
    requestedPeriod && requestedPeriod !== 'all' && /^\d{4}-\d{2}$/.test(requestedPeriod)
      ? requestedPeriod
      : null

  const periodSet = new Set<string>()
  for (const r of records) {
    const ym = extractIsoDateSafe(r.savedAt, asOfDate).slice(0, 7)
    periodSet.add(ym)
  }
  const availablePeriods = [...periodSet].sort((a, b) => b.localeCompare(a))

  const matched = filterPeriod
    ? records.filter((r) => extractIsoDateSafe(r.savedAt, asOfDate).slice(0, 7) === filterPeriod)
    : records

  const openShipments: AccrualOpenShipmentItem[] = []
  const agingCounts: Record<AccrualAgingBucketId, number> = {
    '0_7d': 0,
    '8_30d': 0,
    over_30d: 0,
  }

  const ccyMap = new Map<CurrencyCode, AccrualCurrencySummary>()
  const fwdMap = new Map<string, AccrualForwarderBucket>()

  const getCcySummary = (ccy: CurrencyCode): AccrualCurrencySummary => {
    let entry = ccyMap.get(ccy)
    if (!entry) {
      entry = {
        currency: ccy,
        totalRecords: 0,
        openCount: 0,
        closedCount: 0,
        openBilledMinor: 0,
        openAccrualPayableMinor: 0,
        openDisputedReserveMinor: 0,
        closedPayableMinor: 0,
        realizedRecoveryMinor: 0,
      }
      ccyMap.set(ccy, entry)
    }
    return entry
  }

  for (const rec of matched) {
    const ccy = rec.settlementCurrency
    const status = resolveEffectiveStatus(rec)
    const ccyRow = getCcySummary(ccy)
    ccyRow.totalRecords += 1

    const billed = Math.max(0, Math.round(rec.totalBilledMinor))
    const disputed = Math.max(0, Math.round(rec.totalHardDisputedMinor))
    const audited = Math.max(0, Math.round(rec.auditedPayableMinor))

    if (status === 'pending' || status === 'disputing') {
      const savedDate = extractIsoDateSafe(rec.savedAt, asOfDate)
      const ageDays = Math.max(0, diffDays(savedDate, asOfDate))
      const agingBucket = classifyAging(ageDays)
      agingCounts[agingBucket] += 1

      const fwdName = rec.forwarderName.trim() || 'Unspecified Forwarder'
      openShipments.push({
        id: rec.id,
        shipmentRef: rec.shipmentRef,
        forwarderName: fwdName,
        savedDate,
        ageDays,
        agingBucket,
        status,
        currency: ccy,
        billedMinor: billed,
        disputedReserveMinor: disputed,
        accrualPayableMinor: audited,
      })

      ccyRow.openCount += 1
      ccyRow.openBilledMinor += billed
      ccyRow.openAccrualPayableMinor += audited
      ccyRow.openDisputedReserveMinor += disputed

      const fwdKey = `${fwdName.toLowerCase()}::${ccy}`
      let bucket = fwdMap.get(fwdKey)
      if (!bucket) {
        bucket = {
          forwarderName: fwdName,
          currency: ccy,
          openCount: 0,
          overdueCount: 0,
          maxAgeDays: 0,
          openBilledMinor: 0,
          openAccrualPayableMinor: 0,
          openDisputedReserveMinor: 0,
          shipmentRefs: [],
        }
        fwdMap.set(fwdKey, bucket)
      }
      bucket.openCount += 1
      if (ageDays > 7) bucket.overdueCount += 1
      if (ageDays > bucket.maxAgeDays) bucket.maxAgeDays = ageDays
      bucket.openBilledMinor += billed
      bucket.openAccrualPayableMinor += audited
      bucket.openDisputedReserveMinor += disputed
      bucket.shipmentRefs.push(rec.shipmentRef)
    } else {
      const realized =
        rec.actualRecoveredMinor !== undefined && rec.actualRecoveredMinor >= 0
          ? Math.round(rec.actualRecoveredMinor)
          : status === 'recovered'
            ? disputed
            : 0
      ccyRow.closedCount += 1
      ccyRow.closedPayableMinor += Math.max(0, billed - realized)
      ccyRow.realizedRecoveryMinor += realized
    }
  }

  openShipments.sort((a, b) => b.ageDays - a.ageDays || b.disputedReserveMinor - a.disputedReserveMinor)

  const currencySummaries = [...ccyMap.values()].sort(
    (a, b) => b.openAccrualPayableMinor - a.openAccrualPayableMinor,
  )
  const forwarderBuckets = [...fwdMap.values()].sort(
    (a, b) => b.openAccrualPayableMinor - a.openAccrualPayableMinor,
  )

  // Generate balanced double-entry Month-End Accrual GL Journal Lines per (Forwarder, Currency)
  const acct = ACCRUAL_ACCOUNTS[standard]
  const glLines: AccrualGlLine[] = []
  const debitByCcy = new Map<CurrencyCode, number>()
  const creditByCcy = new Map<CurrencyCode, number>()
  let lineNo = 1

  for (const bucket of forwarderBuckets) {
    if (bucket.openAccrualPayableMinor <= 0) continue
    const refsPreview =
      bucket.shipmentRefs.length <= 3
        ? bucket.shipmentRefs.join(', ')
        : `${bucket.shipmentRefs.slice(0, 3).join(', ')} +${bucket.shipmentRefs.length - 3}`

    glLines.push({
      lineNo: lineNo++,
      direction: 'DR',
      accountCode: acct.debitCode,
      accountNameZh: acct.debitZh,
      accountNameEn: acct.debitEn,
      counterparty: bucket.forwarderName,
      currency: bucket.currency,
      debitMinor: bucket.openAccrualPayableMinor,
      creditMinor: 0,
      shipmentRefs: bucket.shipmentRefs,
      summaryZh: `月末暂估运费 (${bucket.openCount}票: ${refsPreview})`,
      summaryEn: `Month-end freight accrual (${bucket.openCount} shpts: ${refsPreview})`,
    })
    glLines.push({
      lineNo: lineNo++,
      direction: 'CR',
      accountCode: acct.creditCode,
      accountNameZh: acct.creditZh,
      accountNameEn: acct.creditEn,
      counterparty: bucket.forwarderName,
      currency: bucket.currency,
      debitMinor: 0,
      creditMinor: bucket.openAccrualPayableMinor,
      shipmentRefs: bucket.shipmentRefs,
      summaryZh: `应付暂估 — ${bucket.forwarderName} (另含待核减敞口 ${formatMoney(bucket.openDisputedReserveMinor, bucket.currency)})`,
      summaryEn: `Accrued AP — ${bucket.forwarderName} (excl. ${formatMoney(bucket.openDisputedReserveMinor, bucket.currency)} disputed reserve)`,
    })

    debitByCcy.set(
      bucket.currency,
      (debitByCcy.get(bucket.currency) ?? 0) + bucket.openAccrualPayableMinor,
    )
    creditByCcy.set(
      bucket.currency,
      (creditByCcy.get(bucket.currency) ?? 0) + bucket.openAccrualPayableMinor,
    )
  }

  const isBalancedByCurrency: Record<string, boolean> = {}
  for (const [ccy, dr] of debitByCcy.entries()) {
    isBalancedByCurrency[ccy] = dr === (creditByCcy.get(ccy) ?? 0)
  }

  const periodLabel = filterPeriod ?? 'ALL'
  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'month_end_freight_accrual',
    periodLabel,
    asOfDate,
    standard,
    openCount: openShipments.length,
    currencySummaries: currencySummaries.map((c) => ({
      ccy: c.currency,
      accrual: c.openAccrualPayableMinor,
      reserve: c.openDisputedReserveMinor,
    })),
  })

  return {
    periodLabel,
    asOfDate,
    standard,
    availablePeriods,
    totalMatchedRecords: matched.length,
    openShipments,
    agingCounts,
    overdueCount: agingCounts['8_30d'] + agingCounts.over_30d,
    currencySummaries,
    forwarderBuckets,
    glLines,
    isBalancedByCurrency,
    evidenceStamp,
  }
}

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`
  }
  return safe
}

function formatMinorPlain(minor: number, currency: CurrencyCode): string {
  if (minor === 0) return ''
  return fromMinor(minor, currency).toFixed(CURRENCY_DECIMALS[currency])
}

/**
 * Serializes Month-End Freight Accrual GL Journal Lines into UTF-8 BOM ERP CSV
 * (Kingdee / Yonyou / SAP / NetSuite / Xero), formula-injection hardened and JPY-decimal aware.
 */
export function serializeAccrualGlToCsv(
  report: MonthEndAccrualReport,
  locale: 'zh' | 'en' = 'zh',
): string {
  const isZh = locale === 'zh'
  const header = isZh
    ? [
        '暂估期间',
        '凭证日期',
        '准则',
        '行号',
        '借贷方向',
        '科目编码',
        '科目名称',
        '核算往来(货代)',
        '币种',
        '借方金额',
        '贷方金额',
        '摘要',
        '关联单号',
        'SHA-256存证',
      ]
    : [
        'Period',
        'Voucher Date',
        'Standard',
        'Line',
        'Side',
        'Account Code',
        'Account Name',
        'Vendor / Forwarder',
        'Currency',
        'Debit',
        'Credit',
        'Description',
        'Shipment Refs',
        'SHA-256 Seal',
      ]

  const rows = report.glLines.map((line) => [
    report.periodLabel,
    report.asOfDate,
    report.standard,
    String(line.lineNo),
    line.direction,
    line.accountCode,
    isZh ? line.accountNameZh : line.accountNameEn,
    line.counterparty,
    line.currency,
    formatMinorPlain(line.debitMinor, line.currency),
    formatMinorPlain(line.creditMinor, line.currency),
    isZh ? line.summaryZh : line.summaryEn,
    line.shipmentRefs.join('; '),
    report.evidenceStamp.shortCode,
  ])

  const lines = [header, ...rows].map((cols) => cols.map(escapeCsvCell).join(','))
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/**
 * Generates a bilingual WeChat/Email follow-up chase list for open/overdue Credit Note disputes.
 */
export function buildOverdueFollowUpDigest(
  report: MonthEndAccrualReport,
  options?: { locale?: 'zh' | 'en'; minAgeDays?: number },
): string {
  const isZh = (options?.locale ?? 'zh') === 'zh'
  const minAge = Math.max(0, options?.minAgeDays ?? 0)
  const items = report.openShipments.filter((s) => s.ageDays >= minAge)

  if (items.length === 0) {
    return isZh
      ? `FreightLint 月末催办清单（截至 ${report.asOfDate}）：当前无满足条件（账龄 ≥${minAge} 天）的未闭环异议单据。`
      : `FreightLint Follow-Up Digest (as of ${report.asOfDate}): No open disputes aged >= ${minAge} day(s).`
  }

  const byFwd = new Map<string, AccrualOpenShipmentItem[]>()
  for (const item of items) {
    const list = byFwd.get(item.forwarderName) ?? []
    list.push(item)
    byFwd.set(item.forwarderName, list)
  }

  const lines: string[] = [
    isZh
      ? `【月末运费异议与 Credit Note 催办清单】期间: ${report.periodLabel} · 截至 ${report.asOfDate}（共 ${items.length} 票未闭环）`
      : `[Month-End Freight Dispute & Credit Note Follow-Up] Period: ${report.periodLabel} · As of ${report.asOfDate} (${items.length} open)`,
    '',
  ]

  for (const [fwd, list] of byFwd.entries()) {
    lines.push(`■ ${fwd} (${list.length} ${isZh ? '票' : 'shpt(s)'})`)
    for (const s of list) {
      const tag =
        s.ageDays > 30
          ? isZh
            ? '[超30天加急]'
            : '[>30d ESCALATE]'
          : s.ageDays > 7
            ? isZh
              ? '[超7天催办]'
              : '[>7d FOLLOW-UP]'
            : isZh
              ? '[跟进中]'
              : '[OPEN]'
      lines.push(
        isZh
          ? `  - ${s.shipmentRef} ${tag} 账龄 ${s.ageDays} 天 | 原账单 ${formatMoney(s.billedMinor, s.currency)} | 待核减 ${formatMoney(s.disputedReserveMinor, s.currency)} | 暂估审定应付 ${formatMoney(s.accrualPayableMinor, s.currency)}`
          : `  - ${s.shipmentRef} ${tag} Age ${s.ageDays}d | Billed ${formatMoney(s.billedMinor, s.currency)} | Disputed ${formatMoney(s.disputedReserveMinor, s.currency)} | Accrued Payable ${formatMoney(s.accrualPayableMinor, s.currency)}`,
      )
    }
    lines.push('')
  }

  lines.push(
    isZh
      ? `请贵司尽快确认上述争议项并签发正式 Credit Note / 更正账单，以便我司财务完成月末关账付款。存证码: SHA-256 ${report.evidenceStamp.shortCode}`
      : `Please confirm the disputed adjustments above and issue formal Credit Notes / revised invoices to finalize month-end settlement. Digest: SHA-256 ${report.evidenceStamp.shortCode}`,
  )

  return lines.join('\n')
}
