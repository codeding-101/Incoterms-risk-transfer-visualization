import { DEFAULT_RULES_PACK, type ChargeStage, type CurrencyCode, type RulesPack } from '@/rules'
import type { AuditReport, BillLineItem, DestinationRegion, ShipmentContext } from '@/domain/audit/types'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'

export type CustomsRegimeId =
  | 'CHINA_GACC'
  | 'US_CBP'
  | 'EU_UCC'
  | 'UK_HMRC'
  | 'AU_ABF'

export type CustomsLineTreatment =
  | 'dutiable'
  | 'gst_only'
  | 'non_dutiable'
  | 'review_required'

export interface CustomsRegimeSpec {
  id: CustomsRegimeId
  basis: 'CIF' | 'FOB' | 'FOB_DUTY_CIF_GST'
  nameZh: string
  nameEn: string
  statuteZh: string
  statuteEn: string
  defaultDutyRatePct: number
  defaultImportVatRatePct: number
  vatLabelZh: string
  vatLabelEn: string
}

export const CUSTOMS_REGIMES: Record<CustomsRegimeId, CustomsRegimeSpec> = {
  CHINA_GACC: {
    id: 'CHINA_GACC',
    basis: 'CIF',
    nameZh: '中国海关 (CIF 到港卸货前口径)',
    nameEn: 'China Customs GACC (CIF Basis)',
    statuteZh: '《中华人民共和国海关审定进出口货物完税价格办法》（海关总署第213号令）第5条、第15条',
    statuteEn: 'China GACC Decree No. 213 Art. 5 & Art. 15 (CIF Valuation)',
    defaultDutyRatePct: 6,
    defaultImportVatRatePct: 13,
    vatLabelZh: '进口增值税',
    vatLabelEn: 'Import VAT',
  },
  US_CBP: {
    id: 'US_CBP',
    basis: 'FOB',
    nameZh: '美国海关 CBP (FOB 装运港口径)',
    nameEn: 'US CBP (FOB Customs Value)',
    statuteZh: '美国联邦法规 19 CFR § 152.103(a)(5)（国际海/空运费、保险及目的港费用均不计入完税价）',
    statuteEn: '19 CFR § 152.103(a)(5) (International Freight, Insurance & Post-Arrival Excluded)',
    defaultDutyRatePct: 10,
    defaultImportVatRatePct: 0,
    vatLabelZh: '联邦增值税 (0%)',
    vatLabelEn: 'Federal VAT (0%)',
  },
  EU_UCC: {
    id: 'EU_UCC',
    basis: 'CIF',
    nameZh: '欧盟海关 UCC (CIF 欧盟边境口径)',
    nameEn: 'EU Customs UCC (CIF Border Basis)',
    statuteZh: '欧盟海关法典 UCC Art. 71(1)(e) & Art. 72（到港后装卸/DTHC/滞期/内陆派送单独列明可扣减）',
    statuteEn: 'EU UCC Art. 71(1)(e) & Art. 72 (Post-Entry Handling, D&D & Inland Deductible)',
    defaultDutyRatePct: 4.5,
    defaultImportVatRatePct: 19,
    vatLabelZh: '欧盟进口 VAT',
    vatLabelEn: 'EU Import VAT',
  },
  UK_HMRC: {
    id: 'UK_HMRC',
    basis: 'CIF',
    nameZh: '英国海关 HMRC (CIF 英国边境口径)',
    nameEn: 'UK HMRC (CIF UK Border Basis)',
    statuteZh: '英国《跨境贸易法 TCTA 2018》& HMRC Customs Valuation Notice（到港后杂费与滞期费可扣减）',
    statuteEn: 'UK TCTA 2018 & HMRC Valuation Rules (Post-Arrival Charges Deductible)',
    defaultDutyRatePct: 4,
    defaultImportVatRatePct: 20,
    vatLabelZh: '英国进口 VAT',
    vatLabelEn: 'UK Import VAT',
  },
  AU_ABF: {
    id: 'AU_ABF',
    basis: 'FOB_DUTY_CIF_GST',
    nameZh: '澳洲海关 ABF (关税 FOB / GST VoTI)',
    nameEn: 'Australia ABF (FOB Duty / CIF+Duty GST)',
    statuteZh: '澳大利亚《海关法 1901 s.154》（关税按 FOB 剔除国际运费；10% GST 按 VoTI 剔除目的港后段费）',
    statuteEn: 'AU Customs Act 1901 s.154 (FOB Duty Base; 10% GST on VoTI excl. Post-Arrival)',
    defaultDutyRatePct: 5,
    defaultImportVatRatePct: 10,
    vatLabelZh: '澳洲 10% GST',
    vatLabelEn: 'AU 10% GST',
  },
}

export interface CustomsLineClassification {
  lineItemId: string
  rawName: string
  canonicalId: string | null
  stage: ChargeStage
  amountMinor: number
  treatment: CustomsLineTreatment
  reasonZh: string
  reasonEn: string
}

export interface CustomsValuationResult {
  regime: CustomsRegimeSpec
  currency: CurrencyCode
  dutyRatePct: number
  importVatRatePct: number
  usedAuditedPayable: boolean
  totalFreightMinor: number
  dutiableMinor: number
  gstOnlyMinor: number
  nonDutiableMinor: number
  reviewRequiredMinor: number
  /** Estimated import duty saved by excluding non-dutiable charges vs declaring lump-sum Debit Note. */
  overpaidDutyAvoidedMinor: number
  /** Estimated compounded Import VAT/GST saved by separating post-arrival charges + avoided duty. */
  overpaidVatAvoidedMinor: number
  /** Combined Duty + Import VAT/GST overpayment avoided. */
  totalTaxOverpaymentAvoidedMinor: number
  incotermWarningZh: string | null
  incotermWarningEn: string | null
  lines: CustomsLineClassification[]
  evidenceStamp: AuditEvidenceStamp
}

const POST_ARRIVAL_KEYWORD_RE =
  /\b(DTHC|PIERPASS|CHASSIS|DEMURRAGE|DETENTION|STORAGE|DELIVERY\s*ORDER|D\/O|IMPORT\s*CUSTOMS|BROKERAGE|ISF|INLAND\s*DELIVERY|VAT|TAX)\b|目的港|滞港|滞箱|换单|拆箱|进口清关|进口报关|税点|增值税/i

/**
 * Exact BigInt HALF_UP percentage application using basis points (1% = 100 bps).
 */
function applyRateBpsHalfUp(amountMinor: number, rateBps: number): number {
  if (amountMinor <= 0 || rateBps <= 0) return 0
  const num = BigInt(amountMinor) * BigInt(rateBps)
  return Number((num + 5000n) / 10000n)
}

/**
 * Suggests the most relevant import customs jurisdiction from shipment destination region/port.
 */
export function inferDefaultCustomsRegime(shipment: ShipmentContext): CustomsRegimeId {
  const destPort = (shipment.destinationPortCode ?? '').toUpperCase()
  if (destPort.startsWith('US')) return 'US_CBP'
  if (destPort.startsWith('GB')) return 'UK_HMRC'
  if (destPort.startsWith('AU')) return 'AU_ABF'
  if (/^(NL|DE|FR|BE|ES|IT|PL|SE)/.test(destPort)) return 'EU_UCC'

  const lane: DestinationRegion | undefined = shipment.destinationRegion
  if (lane === 'US_WEST' || lane === 'US_EAST') return 'US_CBP'
  if (lane === 'EUROPE') return 'EU_UCC'
  if (lane === 'UK') return 'UK_HMRC'
  if (lane === 'AUSTRALIA') return 'AU_ABF'
  return 'CHINA_GACC'
}

function classifyStageForRegime(
  stage: ChargeStage,
  rawName: string,
  regime: CustomsRegimeSpec,
): { treatment: CustomsLineTreatment; reasonZh: string; reasonEn: string } {
  const isPostArrivalStage =
    stage === 'destination_local' ||
    stage === 'import_customs' ||
    stage === 'import_duties' ||
    stage === 'destination_delivery' ||
    stage === 'exception_dd'

  if (isPostArrivalStage) {
    return {
      treatment: 'non_dutiable',
      reasonZh: '到港/卸货后目的港费用或滞期罚金，单独列明依法不计入完税价格',
      reasonEn: 'Post-arrival destination charge or D&D penalty — legally deductible when itemized',
    }
  }

  if (stage === 'other') {
    if (POST_ARRIVAL_KEYWORD_RE.test(rawName)) {
      return {
        treatment: 'non_dutiable',
        reasonZh: '关键词匹配目的港/清关/税费或滞期项，原则不计入完税价格',
        reasonEn: 'Matched post-arrival / brokerage / tax / D&D keyword — excluded from customs value',
      }
    }
    return {
      treatment: 'review_required',
      reasonZh: '未归类杂费，建议报关前核实发生环节（起运前应税 / 到港后可扣减）',
      reasonEn: 'Unclassified charge — verify whether incurred pre-arrival (dutiable) or post-arrival',
    }
  }

  // Origin local & export customs are dutiable under BOTH CIF and FOB regimes (unless already in FOB invoice price)
  if (stage === 'origin_local' || stage === 'export_customs') {
    return {
      treatment: 'dutiable',
      reasonZh: '装运港离岸前发生的起运港杂费/出口操作费，属完税价格应税基数',
      reasonEn: 'Pre-exportation origin charge — part of customs valuation base (if not in goods price)',
    }
  }

  // International main carriage, surcharges, insurance, security filings
  if (regime.basis === 'FOB') {
    return {
      treatment: 'non_dutiable',
      reasonZh: '美国 CBP FOB 完税口径明确剔除国际干线运费、附加费与保险',
      reasonEn: 'US CBP FOB valuation excludes international freight, surcharges & insurance',
    }
  }

  if (regime.basis === 'FOB_DUTY_CIF_GST') {
    if (stage === 'security_filing') {
      return {
        treatment: 'non_dutiable',
        reasonZh: '安全申报杂费不计入澳洲 FOB 关税基数',
        reasonEn: 'Security filing excluded from AU FOB customs duty base',
      }
    }
    return {
      treatment: 'gst_only',
      reasonZh: '澳洲关税按 FOB 免征，但国际运费/保险计入 10% GST 应税额 (VoTI)',
      reasonEn: 'Excluded from AU FOB Customs Duty, but included in 10% Import GST base (VoTI)',
    }
  }

  // CIF basis (CHINA_GACC, EU_UCC, UK_HMRC)
  return {
    treatment: 'dutiable',
    reasonZh: '到港卸货前的国际主运费、燃油附加费及保险，依法须计入 CIF 完税价格',
    reasonEn: 'International carriage, surcharges & insurance prior to arrival — included in CIF value',
  }
}

/**
 * Splits an audited freight Debit Note into statutory dutiable vs. non-dutiable customs valuation
 * buckets and quantifies exact Duty & Import VAT/GST overpayment avoided via BigInt math.
 */
export function evaluateCustomsValuation(params: {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  regimeId?: CustomsRegimeId
  dutyRatePct?: number
  importVatRatePct?: number
  useAuditedPayable?: boolean
  rulesPack?: RulesPack
}): CustomsValuationResult {
  const { shipment, billItems, report } = params
  const rulesPack = params.rulesPack ?? DEFAULT_RULES_PACK
  const regimeId = params.regimeId ?? inferDefaultCustomsRegime(shipment)
  const regime = CUSTOMS_REGIMES[regimeId]
  const dutyRatePct = Math.max(0, params.dutyRatePct ?? regime.defaultDutyRatePct)
  const importVatRatePct = Math.max(0, params.importVatRatePct ?? regime.defaultImportVatRatePct)
  const usedAuditedPayable = params.useAuditedPayable ?? true
  const currency = report.settlementCurrency

  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const summaryById = new Map(report.lineSummaries.map((s) => [s.lineItemId, s]))

  let totalFreightMinor = 0
  let dutiableMinor = 0
  let gstOnlyMinor = 0
  let nonDutiableMinor = 0
  let reviewRequiredMinor = 0

  const lines: CustomsLineClassification[] = []

  for (const item of billItems) {
    const summary = summaryById.get(item.id)
    if (!summary) continue
    const amountMinor = usedAuditedPayable
      ? summary.auditedPayableMinor
      : summary.billedSettlementMinor
    if (amountMinor <= 0) continue

    const norm = normalizer.normalize(item.rawName)
    const stage: ChargeStage = norm.entry?.stage ?? 'other'
    const cls = classifyStageForRegime(stage, item.rawName, regime)

    totalFreightMinor += amountMinor
    if (cls.treatment === 'dutiable') dutiableMinor += amountMinor
    else if (cls.treatment === 'gst_only') gstOnlyMinor += amountMinor
    else if (cls.treatment === 'non_dutiable') nonDutiableMinor += amountMinor
    else reviewRequiredMinor += amountMinor

    lines.push({
      lineItemId: item.id,
      rawName: item.rawName,
      canonicalId: norm.canonicalId,
      stage,
      amountMinor,
      treatment: cls.treatment,
      reasonZh: cls.reasonZh,
      reasonEn: cls.reasonEn,
    })
  }

  const dutyBps = Math.round(dutyRatePct * 100)
  const vatBps = Math.round(importVatRatePct * 100)

  // Duty avoided if non-dutiable (plus AU gst_only international freight) are excluded vs declaring full Debit Note
  const dutyDeductibleMinor =
    regime.basis === 'FOB_DUTY_CIF_GST' ? nonDutiableMinor + gstOnlyMinor : nonDutiableMinor
  const overpaidDutyAvoidedMinor = applyRateBpsHalfUp(dutyDeductibleMinor, dutyBps)

  // Compounded Import VAT / GST saved on non-dutiable charges + saved customs duty
  const vatDeductibleBaseMinor = nonDutiableMinor + overpaidDutyAvoidedMinor
  const overpaidVatAvoidedMinor = applyRateBpsHalfUp(vatDeductibleBaseMinor, vatBps)
  const totalTaxOverpaymentAvoidedMinor = overpaidDutyAvoidedMinor + overpaidVatAvoidedMinor

  // Incoterms valuation double-counting / omission advisory
  let incotermWarningZh: string | null = null
  let incotermWarningEn: string | null = null
  if (
    (shipment.incoterm === 'CIF' || shipment.incoterm === 'CIP' || shipment.incoterm === 'CFR') &&
    regime.basis === 'CIF'
  ) {
    incotermWarningZh = `当前术语为 ${shipment.incoterm}：商业发票货值通常已含国际主运费，切勿将本账单中「应税到港前运费」重复加报至海关完税价格；仅需将「依法可扣减」目的港费用从申报基数中明确剔除。`
    incotermWarningEn = `Shipment is ${shipment.incoterm}: commercial invoice value typically already includes main freight. Do not double-add dutiable carriage on top of a ${shipment.incoterm} invoice; ensure post-arrival non-dutiable charges remain excluded.`
  } else if (
    (shipment.incoterm === 'CIF' || shipment.incoterm === 'DDP') &&
    regime.basis === 'FOB'
  ) {
    incotermWarningZh = `当前术语为 ${shipment.incoterm} 且目的港采用美国 CBP FOB 口径：须要求卖方/货代在商业发票或本拆分函中单独列明国际海空运费与目的港杂费，方可依据 19 CFR § 152.103 合法扣减免征美国关税。`
    incotermWarningEn = `${shipment.incoterm} entry under US CBP FOB basis: international freight & post-arrival fees MUST be separately itemized on invoices/freight bills to legally deduct them under 19 CFR § 152.103.`
  } else if (
    (shipment.incoterm === 'FOB' || shipment.incoterm === 'EXW' || shipment.incoterm === 'FCA') &&
    regime.basis === 'CIF'
  ) {
    incotermWarningZh = `当前术语为 ${shipment.incoterm} 且采用 CIF 完税口径：报关时须在货值基础上补充申报「应税到港前运费」(${formatMoney(dutiableMinor, currency)})，同时严格剔除「到港后目的港费用」(${formatMoney(nonDutiableMinor, currency)}) 以防多缴关税与进口增值税。`
    incotermWarningEn = `${shipment.incoterm} entry under CIF valuation: add dutiable pre-arrival freight (${formatMoney(dutiableMinor, currency)}) to goods value while strictly excluding post-arrival charges (${formatMoney(nonDutiableMinor, currency)}).`
  }

  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'customs_valuation_split',
    regimeId,
    shipmentRef: shipment.shipmentRef ?? '',
    incoterm: shipment.incoterm,
    dutyBps,
    vatBps,
    dutiableMinor,
    gstOnlyMinor,
    nonDutiableMinor,
    totalTaxOverpaymentAvoidedMinor,
  })

  return {
    regime,
    currency,
    dutyRatePct,
    importVatRatePct,
    usedAuditedPayable,
    totalFreightMinor,
    dutiableMinor,
    gstOnlyMinor,
    nonDutiableMinor,
    reviewRequiredMinor,
    overpaidDutyAvoidedMinor,
    overpaidVatAvoidedMinor,
    totalTaxOverpaymentAvoidedMinor,
    incotermWarningZh,
    incotermWarningEn,
    lines,
    evidenceStamp,
  }
}

/**
 * Generates a ready-to-send bilingual Customs Broker Freight Valuation Split Memo.
 */
export function buildCustomsBrokerMemoText(
  result: CustomsValuationResult,
  shipment: ShipmentContext,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const ccy = result.currency
  const ref = shipment.shipmentRef || 'N/A'
  const lines: string[] = []

  lines.push(
    isZh
      ? `【关务报关运费拆分说明函 / Freight Valuation Split Memo】`
      : `[CUSTOMS BROKER FREIGHT VALUATION SPLIT MEMO]`,
  )
  lines.push(
    isZh
      ? `业务单号/提单号：${ref} ｜ 贸易术语：${shipment.incoterm} ｜ 审价口径：${result.regime.nameZh}`
      : `B/L / Ref: ${ref} | Incoterm: ${shipment.incoterm} | Regime: ${result.regime.nameEn}`,
  )
  lines.push(
    isZh ? `法定依据：${result.regime.statuteZh}` : `Statutory Basis: ${result.regime.statuteEn}`,
  )
  lines.push('')
  lines.push(
    isZh
      ? `1. 应计入完税价格运费 (Dutiable)：${formatMoney(result.dutiableMinor, ccy)}`
      : `1. Dutiable Pre-Arrival Freight: ${formatMoney(result.dutiableMinor, ccy)}`,
  )
  if (result.gstOnlyMinor > 0) {
    lines.push(
      isZh
        ? `2. 免关税但计入 GST/VoTI 国际运费：${formatMoney(result.gstOnlyMinor, ccy)}`
        : `2. Duty-Exempt / GST-Only Intl Freight (VoTI): ${formatMoney(result.gstOnlyMinor, ccy)}`,
    )
  }
  lines.push(
    isZh
      ? `• 依法可扣减非完税费用 (Non-Dutiable)：${formatMoney(result.nonDutiableMinor, ccy)}`
      : `• Legally Non-Dutiable / Deductible Charges: ${formatMoney(result.nonDutiableMinor, ccy)}`,
  )
  if (result.totalTaxOverpaymentAvoidedMinor > 0) {
    lines.push(
      isZh
        ? `• 按关税 ${result.dutyRatePct}% + 进口税 ${result.importVatRatePct}% 测算，正确拆分可避免多缴税费：${formatMoney(result.totalTaxOverpaymentAvoidedMinor, ccy)}（关税 ${formatMoney(result.overpaidDutyAvoidedMinor, ccy)} + 增值税/GST ${formatMoney(result.overpaidVatAvoidedMinor, ccy)}）`
        : `• Estimated Duty (${result.dutyRatePct}%) + VAT/GST (${result.importVatRatePct}%) Overpayment Avoided: ${formatMoney(result.totalTaxOverpaymentAvoidedMinor, ccy)}`,
    )
  }

  lines.push('')
  lines.push(isZh ? '【逐项费用归类清单】' : '[Itemized Valuation Classification]')
  for (const l of result.lines) {
    const tag =
      l.treatment === 'dutiable'
        ? isZh
          ? '[应税]'
          : '[DUTIABLE]'
        : l.treatment === 'gst_only'
          ? isZh
            ? '[仅GST]'
            : '[GST-ONLY]'
          : l.treatment === 'non_dutiable'
            ? isZh
              ? '[扣减免税]'
              : '[NON-DUTIABLE]'
            : isZh
              ? '[待核实]'
              : '[REVIEW]'
    lines.push(
      `  ${tag} ${l.rawName}: ${formatMoney(l.amountMinor, ccy)} — ${isZh ? l.reasonZh : l.reasonEn}`,
    )
  }

  lines.push('')
  lines.push(`Local SHA-256 Digest: ${result.evidenceStamp.shortCode} (FreightLint Local-First)`)
  return lines.join('\n')
}
