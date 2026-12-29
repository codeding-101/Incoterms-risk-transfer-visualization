import { convertMinorCurrency, formatMoney } from '@/domain/primitives/money'
import type { CurrencyCode, RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const JUNK_ADMIN_RE =
  /(?:\b(?:admin(?:istration)?\s*fee|system\s*fee|it\s*fee|archive\s*fee|filing\s*archive|sundries|misc(?:ellaneous)?(?:\s*fee|\s*charges?)?|other\s*charges?|general\s*(?:fee|service)|convenience\s*fee)\b|系统录入费|系统维护费|系统费|信息维护费|文件归档费|档案费|综合服务费|其他杂费|杂费|其他费用|管理费|工本费|办公费)/i

const BANK_WIRE_RE =
  /(?:\b(?:bank\s*(?:fee|charge|wire|transfer)|wire\s*(?:fee|charge)|remittance\s*fee|swift\s*fee)\b|银行手续费|汇款手续费|财务手续费|转账手续费|转账费)/i

const FALLBACK_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CNY: 7.15,
  HKD: 7.8,
  JPY: 152,
}

const HIGH_VALUE_UNKNOWN_USD = 150

function usdMinorToSettlement(
  usdMinor: number,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  if (settlementCurrency === 'USD') return usdMinor
  const fx = benchmarkFxRates.USD ?? FALLBACK_FROM_USD[settlementCurrency]
  return convertMinorCurrency(usdMinor, 'USD', settlementCurrency, fx)
}

/**
 * R10: Stealth Junk Fee, Domestic Bank-Fee Gouging & High-Value Vague Catch-All Detector.
 * - Flags non-standard admin/system/misc fees overlapping with billed DOC or Handling fees.
 * - Flags bank/wire/remittance fees charged on 100% domestic same-currency invoices.
 * - Flags large unrecognized catch-all charges (>= 15% of total bill and >= $150 equiv) for receipt review.
 */
export const junkFeeRule: AuditRule = {
  id: 'R10_JUNK_AND_ANOMALY_FEE',
  category: 'junk_fee',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { settlementCurrency, benchmarkFxRates } = ctx.shipment

    const hasDocOrHandling = ctx.lines.some(
      (l) =>
        l.normalized.canonicalId === 'doc_fee' || l.normalized.canonicalId === 'handling_fee',
    )
    const isPureDomesticCurrency =
      ctx.lines.length > 0 && ctx.lines.every((l) => l.item.currency === settlementCurrency)

    const totalInvoiceMinor = ctx.lines.reduce(
      (sum, l) => sum + Math.max(0, l.billedSettlementMinor),
      0,
    )
    const highValueFloorMinor = usdMinorToSettlement(
      HIGH_VALUE_UNKNOWN_USD * 100,
      settlementCurrency,
      benchmarkFxRates,
    )

    for (const line of ctx.lines) {
      // Only inspect unrecognized non-standard fee names (never false-positive standard taxonomy charges)
      if (line.normalized.canonicalId !== null) continue
      if (line.billedSettlementMinor <= 0) continue

      const raw = line.item.rawName.trim()
      if (!raw) continue

      // 10a. Domestic same-currency bank / wire fee gouging
      if (BANK_WIRE_RE.test(raw) && isPureDomesticCurrency) {
        findings.push({
          id: `R10_BANK_${line.item.id}`,
          ruleId: this.id,
          category: 'junk_fee',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `纯本币结算违规加收银行/汇款手续费`,
          titleEn: `Bank / Wire Fee on Domestic Same-Currency Invoice`,
          detailZh: `本票账单全部费用均以 ${settlementCurrency} 同币种结算（不涉及跨境外币电汇），但货代额外收取「${raw}」${formatMoney(line.billedSettlementMinor, settlementCurrency)}，属于不合理转嫁内部财务成本，建议要求豁免。`,
          detailEn: `All line items on this invoice are billed domestically in ${settlementCurrency} with no cross-border wire conversion, yet "${raw}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) is billed. Request removal.`,
          disputedAmountMinor: line.billedSettlementMinor,
          evidence: {
            reason: 'domestic_bank_fee',
            currency: settlementCurrency,
          },
        })
        continue
      }

      // 10b. Stealth junk / redundant admin / system / misc fee
      if (JUNK_ADMIN_RE.test(raw)) {
        findings.push({
          id: `R10_JUNK_${line.item.id}`,
          ruleId: this.id,
          category: 'junk_fee',
          severity: hasDocOrHandling ? 'warning' : 'advisory',
          lineItemId: line.item.id,
          titleZh: hasDocOrHandling
            ? `疑似重复隐形杂费 / 管理费（已收文件或操作费）`
            : `无明细兜底杂费，建议核实收费依据`,
          titleEn: hasDocOrHandling
            ? `Redundant Stealth Admin / Misc Fee (Overlaps DOC/Handling)`
            : `Vague Catch-All / Miscellaneous Charge`,
          detailZh: hasDocOrHandling
            ? `账单已收取文件费或操作费，却另立「${raw}」收取 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}。此类兜底管理费/系统费常为货代变相加价项，建议要求拆分明细或直接核减。`
            : `「${raw}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 属于非标准兜底费用名目，缺少对应港口/船东收费凭证，建议要求货代提供原始单据。`,
          detailEn: hasDocOrHandling
            ? `Invoice already bills DOC/Handling while adding vague "${raw}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}). Request itemized third-party receipts or removal.`
            : `"${raw}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) is a vague non-standard catch-all charge. Request supporting receipts before payment.`,
          disputedAmountMinor: line.billedSettlementMinor,
          isAdvisory: !hasDocOrHandling,
          evidence: {
            reason: hasDocOrHandling ? 'redundant_admin_junk' : 'vague_misc',
            hasDocOrHandling,
          },
        })
        continue
      }

      // 10c. Unrecognized high-value catch-all line (>= configured % of total invoice and >= $150 equiv)
      const minSharePct = ctx.ruleThresholds?.catchAllMinSharePct ?? 15
      if (
        totalInvoiceMinor > 0 &&
        line.billedSettlementMinor >= highValueFloorMinor &&
        line.billedSettlementMinor * 100 >= totalInvoiceMinor * minSharePct
      ) {
        const sharePct = Math.round((line.billedSettlementMinor / totalInvoiceMinor) * 100)
        findings.push({
          id: `R10_HIGH_UNKNOWN_${line.item.id}`,
          ruleId: this.id,
          category: 'junk_fee',
          severity: 'advisory',
          lineItemId: line.item.id,
          titleZh: `大额非标准费用科目（占总账单 ${sharePct}%）需人工核验`,
          titleEn: `Large Unrecognized Fee (${sharePct}% of Invoice) Needs Verification`,
          detailZh: `「${raw}」金额达 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}（占本票账单总额 ${sharePct}%），但不在国际海空运标准费用词典中，建议核对事前书面确认单或实付水单。`,
          detailEn: `"${raw}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}, ${sharePct}% of total bill) does not match any standard freight charge taxonomy. Verify against written approval or third-party receipts.`,
          disputedAmountMinor: 0,
          isAdvisory: true,
          evidence: {
            reason: 'high_value_unrecognized',
            sharePct,
          },
        })
      }
    }

    return findings
  },
}
