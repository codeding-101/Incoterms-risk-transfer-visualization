import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule, PreparedQuoteLine } from '../types'

function normalizeKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9\u4E00-\u9FFF]+/g, '')
}

/**
 * Primary ocean freight lines billed as "Ocean Freight" should match a contract/quote baseline
 * written as "Ocean Freight All-In" (and vice versa) so unit-rate variance is compared instead
 * of falsely flagging the entire main freight as an unquoted surcharge. Separate surcharges
 * (LSS/BAF/etc.) are still flagged as unquoted under All-In via `quoteHasAllIn`.
 */
const PRIMARY_FREIGHT_EQUIVALENTS: Readonly<Record<string, string>> = {
  ocean_freight: 'ocean_freight_all_in',
  ocean_freight_all_in: 'ocean_freight',
}

/**
 * R4: Compares actual Debit Note items against pre-booking quote baseline.
 * Flags unquoted surprise surcharges and unit-price / total overcharges.
 */
export const quoteVarianceRule: AuditRule = {
  id: 'R4_QUOTE_VARIANCE',
  category: 'quote',
  evaluate(ctx: AuditContext): AuditFinding[] {
    if (ctx.quoteLines.length === 0) return []

    const findings: AuditFinding[] = []
    const { settlementCurrency, benchmarkFxRates } = ctx.shipment

    const quoteByCanonical = new Map<string, PreparedQuoteLine>()
    const quoteByRawKey = new Map<string, PreparedQuoteLine>()
    const quoteHasAllIn = ctx.quoteLines.some((q) => q.normalized.canonicalId === 'ocean_freight_all_in')

    for (const q of ctx.quoteLines) {
      if (q.normalized.canonicalId && !quoteByCanonical.has(q.normalized.canonicalId)) {
        quoteByCanonical.set(q.normalized.canonicalId, q)
      }
      const rawKey = normalizeKey(q.item.rawName)
      if (rawKey && !quoteByRawKey.has(rawKey)) {
        quoteByRawKey.set(rawKey, q)
      }
    }

    for (const line of ctx.lines) {
      if (line.billedOriginalMinor <= 0 || line.billedSettlementMinor <= 0) continue
      const { item } = line
      const canonicalId = line.normalized.canonicalId
      const equivalentCanonicalId = canonicalId
        ? PRIMARY_FREIGHT_EQUIVALENTS[canonicalId]
        : undefined
      const matchedQuote =
        (canonicalId ? quoteByCanonical.get(canonicalId) : undefined) ??
        (equivalentCanonicalId ? quoteByCanonical.get(equivalentCanonicalId) : undefined) ??
        quoteByRawKey.get(normalizeKey(item.rawName))

      if (!matchedQuote) {
        // If quote was All-In and this is a surcharge already covered by All-In, mark clearly as unquoted under All-In
        const underAllIn = quoteHasAllIn && canonicalId !== null && ctx.allInIncludedIds.has(canonicalId)
        findings.push({
          id: `R4_UNQUOTED_${item.id}`,
          ruleId: this.id,
          category: 'quote',
          severity: 'error',
          lineItemId: item.id,
          titleZh: underAllIn ? '全包报价外新增附加费' : '事前报价单未列明的新增费用',
          titleEn: underAllIn ? 'Unquoted Surcharge Beyond All-In Quote' : 'Unquoted Charge Added to Invoice',
          detailZh: underAllIn
            ? `订舱报价为 All-In 全包价，未包含额外收取的「${item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})，建议核减或要求货代提供事前书面确认。`
            : `「${item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 未出现在订舱报价基准中，属于事前未约定的新增收费项。`,
          detailEn: underAllIn
            ? `Pre-booking quote was All-In and did not cover separate "${item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}).`
            : `"${item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) does not appear in the pre-booking quote baseline.`,
          disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
          evidence: {
            underAllIn,
          },
        })
        continue
      }

      // Compare billed vs quoted
      const expectedQty = matchedQuote.item.quantity ?? item.quantity
      const expectedQuoteOrigMinor = multiplyMinorByQuantity(matchedQuote.unitPriceMinor, expectedQty)

      if (item.currency === matchedQuote.item.currency) {
        const diffOrigMinor = line.billedOriginalMinor - expectedQuoteOrigMinor
        if (diffOrigMinor > 0) {
          const overchargeSettlementMinor = convertMinorCurrency(
            diffOrigMinor,
            item.currency,
            settlementCurrency,
            line.effectiveFxRate,
          )
          findings.push({
            id: `R4_OVERQUOTE_${item.id}`,
            ruleId: this.id,
            category: 'quote',
            severity: 'error',
            lineItemId: item.id,
            titleZh: '实收金额高于事前报价',
            titleEn: 'Billed Amount Exceeds Pre-Booking Quote',
            detailZh: `「${item.rawName}」报价基准为 ${formatMoney(expectedQuoteOrigMinor, matchedQuote.item.currency)}（单价 ${formatMoney(matchedQuote.unitPriceMinor, matchedQuote.item.currency)} × ${expectedQty}），账单实收 ${formatMoney(line.billedOriginalMinor, item.currency)}，超出报价 ${formatMoney(overchargeSettlementMinor, settlementCurrency)}。`,
            detailEn: `"${item.rawName}" was quoted at ${formatMoney(expectedQuoteOrigMinor, matchedQuote.item.currency)} (${formatMoney(matchedQuote.unitPriceMinor, matchedQuote.item.currency)} × ${expectedQty}), but invoiced at ${formatMoney(line.billedOriginalMinor, item.currency)} — over-quoted by ${formatMoney(overchargeSettlementMinor, settlementCurrency)}.`,
            disputedAmountMinor: overchargeSettlementMinor,
            evidence: {
              quotedOriginalMinor: expectedQuoteOrigMinor,
              billedOriginalMinor: line.billedOriginalMinor,
            },
          })
        }
      } else {
        const quoteFx =
          matchedQuote.item.currency === settlementCurrency
            ? 1
            : benchmarkFxRates[matchedQuote.item.currency]
        if (quoteFx !== undefined && quoteFx > 0) {
          const expectedQuoteSettlementMinor = convertMinorCurrency(
            expectedQuoteOrigMinor,
            matchedQuote.item.currency,
            settlementCurrency,
            quoteFx,
          )
          const diffSettle = line.billedSettlementMinor - expectedQuoteSettlementMinor
          if (diffSettle > 0) {
            findings.push({
              id: `R4_OVERQUOTE_CCY_${item.id}`,
              ruleId: this.id,
              category: 'quote',
              severity: 'error',
              lineItemId: item.id,
              titleZh: '跨币种折算后高于事前报价',
              titleEn: 'Billed Amount Exceeds Quote After Currency Conversion',
              detailZh: `「${item.rawName}」报价 ${formatMoney(expectedQuoteOrigMinor, matchedQuote.item.currency)} 按基准汇率折合 ${formatMoney(expectedQuoteSettlementMinor, settlementCurrency)}，账单实收折合 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}，高出 ${formatMoney(diffSettle, settlementCurrency)}。`,
              detailEn: `"${item.rawName}" quoted at ${formatMoney(expectedQuoteOrigMinor, matchedQuote.item.currency)} (~${formatMoney(expectedQuoteSettlementMinor, settlementCurrency)}) vs invoiced ${formatMoney(line.billedSettlementMinor, settlementCurrency)} (+${formatMoney(diffSettle, settlementCurrency)}).`,
              disputedAmountMinor: diffSettle,
              evidence: {
                quotedSettlementMinor: expectedQuoteSettlementMinor,
                billedSettlementMinor: line.billedSettlementMinor,
              },
            })
          }
        }
      }
    }

    return findings
  },
}
