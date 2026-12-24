import { formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule, PreparedBillLine } from '../types'

/**
 * R2: Detects duplicate / alias-disguised charges (e.g. THC + 码头操作费, THC + ORC, DOC + 提单费)
 * and surcharges billed separately alongside an All-In ocean freight rate.
 */
export const duplicateRule: AuditRule = {
  id: 'R2_DUPLICATE',
  category: 'duplicate',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { settlementCurrency } = ctx.shipment

    // 2a. Duplicate canonical charge or conflict group within same container/shipment scope
    const seenByKey = new Map<string, PreparedBillLine>()

    for (const line of ctx.lines) {
      const entry = line.normalized.entry
      if (!entry) continue

      const groupKey = entry.conflictGroup ?? entry.id
      const scope = (line.item.containerNo ?? '__SHIPMENT__').trim().toUpperCase()
      const compositeKey = `${groupKey}::${scope}`

      const first = seenByKey.get(compositeKey)
      if (!first) {
        seenByKey.set(compositeKey, line)
        continue
      }

      const isConflictPair = first.normalized.canonicalId !== line.normalized.canonicalId
      findings.push({
        id: `R2_DUP_${line.item.id}`,
        ruleId: this.id,
        category: 'duplicate',
        severity: 'error',
        lineItemId: line.item.id,
        relatedLineItemIds: [first.item.id],
        titleZh: isConflictPair ? '互斥科目疑似重复收费' : '换马甲重复收费',
        titleEn: isConflictPair ? 'Mutually Exclusive Charge Conflict' : 'Duplicate Charge Detected',
        detailZh: isConflictPair
          ? `「${line.item.rawName}」(${entry.nameZh}) 与同票已收项「${first.item.rawName}」(${first.normalized.entry?.nameZh}) 属于互斥端口费用组，通常不可重复收取，疑似重复计费 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}。`
          : `「${line.item.rawName}」与已收项「${first.item.rawName}」均归属同一标准科目「${entry.nameZh}」，疑似换名重复计费 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}。`,
        detailEn: isConflictPair
          ? `"${line.item.rawName}" (${entry.nameEn}) conflicts with "${first.item.rawName}" (${first.normalized.entry?.nameEn}) in the same exclusive charge group (${formatMoney(line.billedSettlementMinor, settlementCurrency)}).`
          : `"${line.item.rawName}" maps to the same canonical charge "${entry.nameEn}" as "${first.item.rawName}" — suspected duplicate billing of ${formatMoney(line.billedSettlementMinor, settlementCurrency)}.`,
        disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
        evidence: {
          firstLineId: first.item.id,
          firstRawName: first.item.rawName,
          conflictGroup: groupKey,
        },
      })
    }

    // 2b. Surcharges separately billed when Ocean Freight All-In is present
    if (ctx.allInPresent) {
      const allInLine = ctx.lines.find((l) => l.normalized.canonicalId === 'ocean_freight_all_in')
      for (const line of ctx.lines) {
        const canonicalId = line.normalized.canonicalId
        if (!canonicalId || !ctx.allInIncludedIds.has(canonicalId)) continue

        findings.push({
          id: `R2_ALLIN_${line.item.id}`,
          ruleId: this.id,
          category: 'duplicate',
          severity: 'error',
          lineItemId: line.item.id,
          relatedLineItemIds: allInLine ? [allInLine.item.id] : undefined,
          titleZh: 'All-In 全包价下重复拆收附加费',
          titleEn: 'Surcharge Billed Separately Under All-In Rate',
          detailZh: `账单已包含全包海运费「${allInLine?.item.rawName ?? 'All-In'}」，不应再单独收取「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})。`,
          detailEn: `Invoice already includes All-In ocean freight ("${allInLine?.item.rawName ?? 'All-In'}"), so "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) should not be billed separately.`,
          disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
          evidence: {
            allInLineId: allInLine?.item.id ?? '',
            canonicalId,
          },
        })
      }
    }

    return findings
  },
}
