import { DEFAULT_RULES_PACK, type ChargeStage, type CurrencyCode, type RulesPack, type TradeParty } from '@/rules'
import type { BatchSoaAuditReport } from '@/domain/audit/batchAudit'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { CURRENCY_DECIMALS, fromMinor } from '@/domain/primitives/money'

export type AccountingStandardId = 'CAS_CN' | 'IFRS_GAAP'

export interface GlAccountSpec {
  code: string
  nameZh: string
  nameEn: string
}

export interface GlJournalLine {
  lineNo: number
  direction: 'DR' | 'CR'
  accountCode: string
  accountNameZh: string
  accountNameEn: string
  summaryZh: string
  summaryEn: string
  counterparty: string
  shipmentRefs: string[]
  currency: CurrencyCode
  debitMinor: number
  creditMinor: number
}

export interface GlAccountingVoucher {
  standard: AccountingStandardId
  voucherDate: string
  scope: 'single' | 'soa'
  userRole: TradeParty
  counterparty: string
  currency: CurrencyCode
  shipmentRefs: string[]
  lines: GlJournalLine[]
  totalDebitMinor: number
  totalCreditMinor: number
  /** Guaranteed true via exact integer minor-unit double-entry balancing. */
  isBalanced: boolean
  evidenceStamp: AuditEvidenceStamp
}

type GlBucketKey =
  | 'inventory_pre_arrival'
  | 'main_freight'
  | 'origin_handling'
  | 'dest_handling'
  | 'exception_dd'
  | 'tax_vat'

const ACCOUNTS_CAS_CN: Record<GlBucketKey | 'ap_vendor', GlAccountSpec> = {
  inventory_pre_arrival: {
    code: '1405.01',
    nameZh: '库存商品 — 进口采购运费 (CAS 1 资本化)',
    nameEn: 'Inventory — Capitalized Import Freight (CAS 1)',
  },
  main_freight: {
    code: '6601.01',
    nameZh: '销售费用 — 国际海空铁主运费',
    nameEn: 'Selling Expense — Intl Main Freight',
  },
  origin_handling: {
    code: '6601.02',
    nameZh: '销售费用 — 起运港杂与报关费',
    nameEn: 'Selling Expense — Origin Local & Export Customs',
  },
  dest_handling: {
    code: '6601.03',
    nameZh: '销售费用 — 目的港杂及清关派送费',
    nameEn: 'Selling Expense — Destination & Brokerage Fees',
  },
  exception_dd: {
    code: '6601.09',
    nameZh: '管理/异常费用 — 滞港滞箱与查验损失',
    nameEn: 'Exception Expense — Avoidable D&D & Penalties',
  },
  tax_vat: {
    code: '2221.01',
    nameZh: '应交税费 — 应交增值税 (进项税额/代垫税)',
    nameEn: 'Tax Payable — Input VAT / Import Tax Outlay',
  },
  ap_vendor: {
    code: '2202.01',
    nameZh: '应付账款 — 国际物流供应商',
    nameEn: 'Accounts Payable — Freight Forwarders',
  },
}

const ACCOUNTS_IFRS_GAAP: Record<GlBucketKey | 'ap_vendor', GlAccountSpec> = {
  inventory_pre_arrival: {
    code: '1210',
    nameZh: '在途库存采购运费 (IAS 2 资本化)',
    nameEn: 'Inventory-in-Transit Freight (IAS 2 Capitalized)',
  },
  main_freight: {
    code: '6110',
    nameZh: '主营国际运输费 (Freight-Out)',
    nameEn: 'Freight-Out — Ocean / Air / Express / Rail',
  },
  origin_handling: {
    code: '6120',
    nameZh: '起运港操作与出口报关费',
    nameEn: 'Export Origin Handling & Customs Clearance',
  },
  dest_handling: {
    code: '6130',
    nameZh: '目的港处理、进口清关与派送费',
    nameEn: 'Post-Arrival Destination, Brokerage & Delivery',
  },
  exception_dd: {
    code: '6190',
    nameZh: '异常物流损失 — 滞期/滞箱/罚金',
    nameEn: 'Avoidable Demurrage, Detention & Penalty Loss',
  },
  tax_vat: {
    code: '1420',
    nameZh: '待抵扣进项税 / 进口关税代垫',
    nameEn: 'Recoverable Input VAT / Customs Duty Outlay',
  },
  ap_vendor: {
    code: '2010',
    nameZh: '应付账款 — 货代物流商',
    nameEn: 'Accounts Payable — Logistics Vendors',
  },
}

function classifyStageToGlBucket(
  stage: ChargeStage,
  canonicalId: string | null,
  userRole: TradeParty,
): GlBucketKey {
  if (canonicalId === 'freight_vat_tax' || stage === 'import_duties') {
    return 'tax_vat'
  }
  if (stage === 'exception_dd') {
    return 'exception_dd'
  }
  if (
    stage === 'destination_local' ||
    stage === 'import_customs' ||
    stage === 'destination_delivery'
  ) {
    return 'dest_handling'
  }
  // Buyer-side imports: IAS 2 / CAS 1 capitalizes pre-arrival carriage & origin handling into Inventory Cost
  if (userRole === 'buyer') {
    return 'inventory_pre_arrival'
  }
  if (stage === 'main_carriage' || stage === 'main_surcharge' || stage === 'insurance') {
    return 'main_freight'
  }
  return 'origin_handling'
}

const BUCKET_ORDER: GlBucketKey[] = [
  'inventory_pre_arrival',
  'main_freight',
  'origin_handling',
  'dest_handling',
  'tax_vat',
  'exception_dd',
]

function buildVoucherFromBuckets(params: {
  standard: AccountingStandardId
  voucherDate: string
  scope: 'single' | 'soa'
  userRole: TradeParty
  counterparty: string
  currency: CurrencyCode
  shipmentRefs: string[]
  buckets: Map<GlBucketKey, { minor: number; refs: Set<string>; lineCount: number }>
}): GlAccountingVoucher {
  const { standard, voucherDate, scope, userRole, counterparty, currency, shipmentRefs, buckets } = params
  const chart = standard === 'CAS_CN' ? ACCOUNTS_CAS_CN : ACCOUNTS_IFRS_GAAP

  const lines: GlJournalLine[] = []
  let totalDebitMinor = 0
  let lineNo = 1

  for (const key of BUCKET_ORDER) {
    const entry = buckets.get(key)
    if (!entry || entry.minor <= 0) continue
    const acct = chart[key]
    const refList = Array.from(entry.refs)
    const refTag = refList.length <= 2 ? refList.join(', ') : `${refList[0]} 等 ${refList.length} 票`
    totalDebitMinor += entry.minor
    lines.push({
      lineNo: lineNo++,
      direction: 'DR',
      accountCode: acct.code,
      accountNameZh: acct.nameZh,
      accountNameEn: acct.nameEn,
      summaryZh: `计提${acct.nameZh.split('—')[1]?.trim() ?? acct.nameZh} (${refTag})`,
      summaryEn: `Accrue ${acct.nameEn} (${refList.slice(0, 2).join(', ')})`,
      counterparty,
      shipmentRefs: refList,
      currency,
      debitMinor: entry.minor,
      creditMinor: 0,
    })
  }

  // Balancing Credit entry to Accounts Payable (exact Sum(Dr) === Sum(Cr))
  const ap = chart.ap_vendor
  if (totalDebitMinor > 0) {
    lines.push({
      lineNo: lineNo++,
      direction: 'CR',
      accountCode: ap.code,
      accountNameZh: ap.nameZh,
      accountNameEn: ap.nameEn,
      summaryZh: `应付物流费 — ${counterparty} (${shipmentRefs.length} 票审定应付)`,
      summaryEn: `AP Freight Settlement — ${counterparty} (${shipmentRefs.length} ref(s))`,
      counterparty,
      shipmentRefs,
      currency,
      debitMinor: 0,
      creditMinor: totalDebitMinor,
    })
  }

  const totalCreditMinor = totalDebitMinor
  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'gl_accounting_voucher',
    standard,
    scope,
    voucherDate,
    counterparty,
    currency,
    totalDebitMinor,
    totalCreditMinor,
    lines: lines.map((l) => `${l.direction}:${l.accountCode}:${l.debitMinor}:${l.creditMinor}`),
  })

  return {
    standard,
    voucherDate,
    scope,
    userRole,
    counterparty,
    currency,
    shipmentRefs,
    lines,
    totalDebitMinor,
    totalCreditMinor,
    isBalanced: totalDebitMinor === totalCreditMinor,
    evidenceStamp,
  }
}

/**
 * Generates an exact double-entry ERP GL Journal Voucher from an audited Single-Bill report.
 */
export function buildSingleBillGlVoucher(params: {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  standard?: AccountingStandardId
  voucherDate?: string
  rulesPack?: RulesPack
}): GlAccountingVoucher {
  const { shipment, billItems, report } = params
  const standard = params.standard ?? 'CAS_CN'
  const voucherDate = params.voucherDate ?? new Date().toISOString().slice(0, 10)
  const rulesPack = params.rulesPack ?? DEFAULT_RULES_PACK
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const summaryById = new Map(report.lineSummaries.map((s) => [s.lineItemId, s]))
  const ref = shipment.shipmentRef?.trim() || 'N/A'

  const buckets = new Map<GlBucketKey, { minor: number; refs: Set<string>; lineCount: number }>()
  for (const item of billItems) {
    const ls = summaryById.get(item.id)
    if (!ls || ls.auditedPayableMinor <= 0) continue
    const norm = normalizer.normalize(item.rawName)
    const stage: ChargeStage = norm.entry?.stage ?? 'other'
    const key = classifyStageToGlBucket(stage, norm.canonicalId, shipment.userRole)
    const cur = buckets.get(key) ?? { minor: 0, refs: new Set<string>(), lineCount: 0 }
    cur.minor += ls.auditedPayableMinor
    cur.refs.add(ref)
    cur.lineCount += 1
    buckets.set(key, cur)
  }

  return buildVoucherFromBuckets({
    standard,
    voucherDate,
    scope: 'single',
    userRole: shipment.userRole,
    counterparty: shipment.forwarderName?.trim() || 'Forwarder',
    currency: report.settlementCurrency,
    shipmentRefs: [ref],
    buckets,
  })
}

/**
 * Generates a consolidated double-entry ERP GL Journal Voucher for an entire Monthly SOA batch.
 */
export function buildSoaBatchGlVoucher(params: {
  batch: BatchSoaAuditReport
  forwarderName: string
  standard?: AccountingStandardId
  voucherDate?: string
  rulesPack?: RulesPack
}): GlAccountingVoucher {
  const { batch, forwarderName } = params
  const standard = params.standard ?? 'CAS_CN'
  const voucherDate = params.voucherDate ?? new Date().toISOString().slice(0, 10)
  const rulesPack = params.rulesPack ?? DEFAULT_RULES_PACK
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)

  const buckets = new Map<GlBucketKey, { minor: number; refs: Set<string>; lineCount: number }>()
  const allRefs: string[] = []
  let primaryRole: TradeParty = 'seller'

  for (const s of batch.shipments) {
    allRefs.push(s.blNo)
    primaryRole = s.shipment.userRole
    const summaryById = new Map(s.report.lineSummaries.map((ls) => [ls.lineItemId, ls]))
    for (const item of s.billItems) {
      const ls = summaryById.get(item.id)
      if (!ls || ls.auditedPayableMinor <= 0) continue
      const norm = normalizer.normalize(item.rawName)
      const stage: ChargeStage = norm.entry?.stage ?? 'other'
      const key = classifyStageToGlBucket(stage, norm.canonicalId, s.shipment.userRole)
      const cur = buckets.get(key) ?? { minor: 0, refs: new Set<string>(), lineCount: 0 }
      cur.minor += ls.auditedPayableMinor
      cur.refs.add(s.blNo)
      cur.lineCount += 1
      buckets.set(key, cur)
    }
  }

  return buildVoucherFromBuckets({
    standard,
    voucherDate,
    scope: 'soa',
    userRole: primaryRole,
    counterparty: forwarderName || 'Monthly SOA Forwarder',
    currency: batch.settlementCurrency,
    shipmentRefs: allRefs,
    buckets,
  })
}

function escapeCsvCell(raw: string): string {
  // Prevent Excel / ERP CSV formula injection (=, +, -, @)
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

/**
 * Serializes a balanced GL Accounting Voucher to UTF-8 BOM CSV ready for Kingdee / Yonyou / SAP / Xero import.
 */
export function serializeGlVoucherToCsv(
  voucher: GlAccountingVoucher,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const ccy = voucher.currency
  const dec = CURRENCY_DECIMALS[ccy]
  const header = isZh
    ? ['凭证日期', '行号', '借贷方向', '科目代码', '科目名称', '摘要', '往来核算/货代', '币种', '借方金额', '贷方金额', '参考提单号']
    : ['Voucher Date', 'Line', 'Dr/Cr', 'Account Code', 'Account Name', 'Description', 'Vendor', 'Currency', 'Debit', 'Credit', 'Reference B/Ls']

  const rows: string[][] = [header]
  for (const l of voucher.lines) {
    rows.push([
      voucher.voucherDate,
      String(l.lineNo),
      l.direction,
      l.accountCode,
      isZh ? l.accountNameZh : l.accountNameEn,
      isZh ? l.summaryZh : l.summaryEn,
      l.counterparty,
      ccy,
      l.debitMinor > 0 ? fromMinor(l.debitMinor, ccy).toFixed(dec) : '',
      l.creditMinor > 0 ? fromMinor(l.creditMinor, ccy).toFixed(dec) : '',
      l.shipmentRefs.join('; '),
    ])
  }

  return `\uFEFF${rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n')}`
}
