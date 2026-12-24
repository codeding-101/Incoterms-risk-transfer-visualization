import { formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

function normRef(ref: string | undefined): string {
  return (ref ?? '').trim().toUpperCase().replace(/\s+/g, '')
}

function normName(name: string): string {
  return name.trim().toUpperCase().replace(/[^A-Z0-9\u4E00-\u9FFF]+/g, '')
}

/**
 * R8: Cross-checks current invoice lines against previously archived local IndexedDB ledger records
 * sharing the same shipmentRef / B/L number to catch cross-month double billing.
 */
export const priorLedgerDuplicateRule: AuditRule = {
  id: 'R8_PRIOR_LEDGER_DUP',
  category: 'prior_duplicate',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const currentRef = normRef(ctx.shipment.shipmentRef)
    if (!currentRef || ctx.priorLedgerRefs.length === 0) return []

    const matchingRecords = ctx.priorLedgerRefs.filter((r) => normRef(r.shipmentRef) === currentRef)
    if (matchingRecords.length === 0) return []

    const findings: AuditFinding[] = []
    const { settlementCurrency } = ctx.shipment

    for (const line of ctx.lines) {
      const canonicalId = line.normalized.canonicalId
      const rawKey = normName(line.item.rawName)

      let hitRecord: (typeof matchingRecords)[number] | null = null
      for (const rec of matchingRecords) {
        const matched = rec.billedLineKeys.some((prev) => {
          if (canonicalId && prev.canonicalId && canonicalId === prev.canonicalId) return true
          return rawKey.length > 0 && normName(prev.rawName) === rawKey
        })
        if (matched) {
          hitRecord = rec
          break
        }
      }

      if (!hitRecord) continue

      const archivedDate = hitRecord.savedAt.slice(0, 10)
      findings.push({
        id: `R8_PRIOR_${line.item.id}`,
        ruleId: this.id,
        category: 'prior_duplicate',
        severity: 'error',
        lineItemId: line.item.id,
        titleZh: '疑似跨月重复请款（命中历史台账）',
        titleEn: 'Cross-Month Duplicate Billing (Matched Prior Ledger)',
        detailZh: `单号/提单号「${ctx.shipment.shipmentRef}」的「${line.item.rawName}」已于 ${archivedDate} 归档在本地历史台账中（对账方：${hitRecord.forwarderName}），本次账单再次请款 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}，请核查是否重复开票！`,
        detailEn: `Shipment "${ctx.shipment.shipmentRef}" already has "${line.item.rawName}" archived in your local ledger on ${archivedDate} (${hitRecord.forwarderName}). Re-billing ${formatMoney(line.billedSettlementMinor, settlementCurrency)} indicates potential cross-month double billing.`,
        disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
        evidence: {
          priorRecordId: hitRecord.recordId,
          priorArchivedDate: archivedDate,
          shipmentRef: ctx.shipment.shipmentRef ?? '',
        },
      })
    }

    return findings
  },
}
