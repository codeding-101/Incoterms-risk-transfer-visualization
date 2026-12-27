import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

/**
 * R3: Catches per-B/L charges (DOC, AMS, ENS, EDI, Export Customs, Booking, D/O, Telex)
 * that are improperly multiplied by container count on multi-container FCL shipments.
 */
export const unitMismatchRule: AuditRule = {
  id: 'R3_UNIT_MISMATCH',
  category: 'unit',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { transportMode, containerCount, blCount, settlementCurrency } = ctx.shipment

    if ((transportMode !== 'FCL' && transportMode !== 'RAIL') || containerCount <= blCount) {
      return findings
    }

    for (const line of ctx.lines) {
      if (line.billedOriginalMinor <= 0 || line.billedSettlementMinor <= 0) continue
      const entry = line.normalized.entry
      if (!entry || entry.expectedUnitFcl !== 'per_bl') continue

      const { item } = line
      const billedPerContainer = item.unit === 'per_container'
      const inflatedQuantity = item.quantity > blCount

      if (!billedPerContainer && !inflatedQuantity) continue

      const expectedOrigMinor = multiplyMinorByQuantity(line.unitPriceMinor, blCount)
      const diffOrigMinor = line.billedOriginalMinor - expectedOrigMinor
      const overchargeSettlementMinor =
        diffOrigMinor > 0
          ? convertMinorCurrency(diffOrigMinor, item.currency, settlementCurrency, line.effectiveFxRate)
          : 0

      findings.push({
        id: `R3_UNIT_${item.id}`,
        ruleId: this.id,
        category: 'unit',
        severity: 'error',
        lineItemId: item.id,
        titleZh: '按票费用疑似误按柜数收取',
        titleEn: 'Per-B/L Charge Improperly Billed Per Container',
        detailZh: `「${item.rawName}」(${entry.nameZh}) 惯例按票 (Per B/L) 收取，本票共 ${blCount} 份提单、${containerCount} 个柜，但账单按数量 ${item.quantity}（单位 ${item.unit}）收取，疑似多收 ${formatMoney(overchargeSettlementMinor, settlementCurrency)}。`,
        detailEn: `"${item.rawName}" (${entry.nameEn}) is normally billed Per B/L (${blCount} B/L across ${containerCount} containers), but invoice bills qty ${item.quantity} (${item.unit}), overcharging ${formatMoney(overchargeSettlementMinor, settlementCurrency)}.`,
        disputedAmountMinor: overchargeSettlementMinor,
        evidence: {
          expectedUnit: 'per_bl',
          billedUnit: item.unit,
          blCount,
          containerCount,
          billedQuantity: item.quantity,
        },
      })
    }

    return findings
  },
}
