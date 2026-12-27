import { validateIsoContainerNo } from '@/domain/primitives/isoContainer'
import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const REEFER_ONLY_CHARGE_IDS = new Set(['reefer_plugin', 'reefer_pti', 'reefer_genset'])

/**
 * R15: Equipment & Container Coherence Auditor
 * - Flags Reefer-only surcharges (Plug-in, PTI, Genset) erroneously billed on dry containers.
 * - Verifies ISO 6346 container check digits when container numbers appear on bill lines.
 * - Audits mixed-container breakdown totals against billed `per_container` quantities.
 */
export const equipmentCoherenceRule: AuditRule = {
  id: 'R15_EQUIPMENT_AND_CONTAINER_AUDIT',
  category: 'equipment',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const findings: AuditFinding[] = []
    const {
      transportMode,
      containerSize,
      containerBreakdown,
      settlementCurrency,
    } = ctx.shipment

    const hasReeferInBreakdown = (containerBreakdown?.['40RF'] ?? 0) > 0
    const isReeferShipment = containerSize === '40RF' || hasReeferInBreakdown
    const breakdownEntries = containerBreakdown
      ? Object.entries(containerBreakdown).filter(([, count]) => typeof count === 'number' && count > 0)
      : []
    const breakdownTotalCount = breakdownEntries.reduce((sum, [, count]) => sum + (count ?? 0), 0)
    const breakdownSummary = breakdownEntries.map(([size, count]) => `${count}×${size}`).join(' + ')

    for (const line of ctx.lines) {
      const { item, normalized } = line
      const canonicalId = normalized.canonicalId

      // 15a. Dry FCL / LCL / AIR shipment erroneously billed Reefer-only surcharges
      if (
        line.billedOriginalMinor > 0 &&
        line.billedSettlementMinor > 0 &&
        canonicalId &&
        REEFER_ONLY_CHARGE_IDS.has(canonicalId) &&
        !isReeferShipment
      ) {
        const eqLabel =
          transportMode === 'FCL' ? (containerSize ?? '40HQ') : transportMode
        findings.push({
          id: `R15_DRY_REEFER_${item.id}`,
          ruleId: this.id,
          category: 'equipment',
          severity: 'error',
          lineItemId: item.id,
          titleZh: `非冷柜货物违规加收冷柜专属费（${eqLabel}）`,
          titleEn: `Reefer-Only Surcharge Billed on Non-Reefer Cargo (${eqLabel})`,
          detailZh: `本票发运柜型为普通干货/非冷柜（${eqLabel}），但账单加收了冷柜专属费用「${item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})。除非实际使用 40RF 冷藏箱，否则应全额核减。`,
          detailEn: `Shipment equipment is dry/non-reefer (${eqLabel}), yet invoice bills reefer-only charge "${item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}). Request full credit unless a 40RF reefer container was actually used.`,
          disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
          evidence: {
            equipment: eqLabel,
            chargeId: canonicalId,
          },
        })
      }

      // 15b. ISO 6346 container check-digit validation on bill lines carrying container numbers
      const rawCntr = item.containerNo?.trim()
      if (rawCntr) {
        const iso = validateIsoContainerNo(rawCntr)
        if (!iso.formatValid || !iso.checkDigitValid) {
          findings.push({
            id: `R15_ISO_CNTR_${item.id}`,
            ruleId: this.id,
            category: 'equipment',
            severity: 'warning',
            lineItemId: item.id,
            titleZh: `箱号 ISO 6346 校验异常（${iso.normalized || rawCntr}）`,
            titleEn: `Invalid ISO 6346 Container Check Digit (${iso.normalized || rawCntr})`,
            detailZh: iso.formatValid
              ? `费用「${item.rawName}」关联箱号「${iso.normalized}」未通过 ISO 6346 校验位数学验算（实填末位 ${iso.actualCheckDigit}，理论校验位应为 ${iso.expectedCheckDigit}），请核查是否串单或录错箱号。`
              : `费用「${item.rawName}」关联箱号「${rawCntr}」不符合 ISO 6346 标准 11 位编码（4位字母+7位数字），请核查是否录错或混入他票箱号。`,
            detailEn: iso.formatValid
              ? `Container "${iso.normalized}" on "${item.rawName}" fails ISO 6346 check-digit validation (got ${iso.actualCheckDigit}, expected ${iso.expectedCheckDigit}). Verify against B/L to rule out cross-billed containers.`
              : `Container "${rawCntr}" on "${item.rawName}" does not match standard 11-character ISO 6346 format (4 letters + 7 digits).`,
            disputedAmountMinor: 0,
            isAdvisory: true,
            evidence: {
              containerNo: iso.normalized || rawCntr,
              formatValid: iso.formatValid,
              expectedCheckDigit: iso.expectedCheckDigit ?? -1,
            },
          })
        }
      }

      // 15c. Mixed-container breakdown coherence for per_container charges
      if (
        transportMode === 'FCL' &&
        breakdownTotalCount > 0 &&
        item.unit === 'per_container' &&
        line.billedOriginalMinor > 0 &&
        item.quantity > breakdownTotalCount
      ) {
        const excessQty = item.quantity - breakdownTotalCount
        const excessOrigMinor = multiplyMinorByQuantity(line.unitPriceMinor, excessQty)
        const excessSettleMinor = convertMinorCurrency(
          excessOrigMinor,
          item.currency,
          settlementCurrency,
          line.effectiveFxRate,
        )
        findings.push({
          id: `R15_MIXED_QTY_${item.id}`,
          ruleId: this.id,
          category: 'equipment',
          severity: 'error',
          lineItemId: item.id,
          titleZh: `按柜计费数量超出混装总柜数（收 ${item.quantity} 柜 / 实际 ${breakdownTotalCount} 柜）`,
          titleEn: `Per-Container Quantity Exceeds Mixed Container Total (${item.quantity} vs ${breakdownTotalCount})`,
          detailZh: `本票混装明细为 ${breakdownSummary}（合计 ${breakdownTotalCount} 柜），但「${item.rawName}」按 ${item.quantity} 柜计费，多计 ${excessQty} 柜（折合 ${formatMoney(excessSettleMinor, settlementCurrency)}），建议核减。`,
          detailEn: `Mixed container breakdown is ${breakdownSummary} (${breakdownTotalCount} total), but "${item.rawName}" is billed for ${item.quantity} container(s) — excess of ${excessQty} container(s) (${formatMoney(excessSettleMinor, settlementCurrency)}).`,
          disputedAmountMinor: Math.max(0, excessSettleMinor),
          evidence: {
            breakdown: breakdownSummary,
            expectedContainers: breakdownTotalCount,
            billedQuantity: item.quantity,
          },
        })
      }
    }

    return findings
  },
}
