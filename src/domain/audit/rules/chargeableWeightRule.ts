import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
} from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule, ShipmentContext } from '../types'

export interface ChargeableMetrics {
  mode: 'LCL' | 'AIR' | 'EXPRESS'
  actualVolumeCbm: number
  actualGrossWeightKg: number
  ratioKgPerCbm: number
  /** Expected billable quantity (CBM/RT for LCL, KG for AIR/EXPRESS). */
  expectedChargeableQty: number
  unitLabel: 'CBM/RT' | 'KG'
}

/**
 * Computes standard chargeable quantity for LCL (W/M revenue tons, min 1 CBM),
 * AIR (IATA 1:167 / ÷6000 rounded up to 0.5 kg), and EXPRESS (courier 1:200 / ÷5000 rounded up to 0.5 kg).
 */
export function computeChargeableMetrics(shipment: ShipmentContext): ChargeableMetrics | null {
  const mode = shipment.transportMode
  if (mode !== 'LCL' && mode !== 'AIR' && mode !== 'EXPRESS') return null

  const cbm = shipment.volumeCbm ?? 0
  const kg = shipment.actualGrossWeightKg ?? 0
  if (cbm <= 0 && kg <= 0) return null

  if (mode === 'LCL') {
    const ratio = shipment.volumetricRatioKgPerCbm ?? 1000
    const weightRt = kg > 0 ? kg / ratio : 0
    const rawRt = Math.max(cbm, weightRt, 1)
    const expectedChargeableQty = Number(rawRt.toFixed(3))
    return {
      mode: 'LCL',
      actualVolumeCbm: cbm,
      actualGrossWeightKg: kg,
      ratioKgPerCbm: ratio,
      expectedChargeableQty,
      unitLabel: 'CBM/RT',
    }
  }

  // AIR: IATA standard 1 CBM = 167 KG (÷6000); EXPRESS: DHL/FedEx/UPS 1 CBM = 200 KG (÷5000)
  const defaultRatio = mode === 'EXPRESS' ? 200 : 167
  const ratio = shipment.volumetricRatioKgPerCbm ?? defaultRatio
  const volumetricKg = cbm * ratio
  const rawKg = Math.max(kg, volumetricKg)
  const expectedChargeableQty = Math.ceil(rawKg * 2) / 2
  return {
    mode,
    actualVolumeCbm: cbm,
    actualGrossWeightKg: kg,
    ratioKgPerCbm: ratio,
    expectedChargeableQty,
    unitLabel: 'KG',
  }
}

/**
 * R7: Detects inflated LCL chargeable volume (CBM/RT) or AIR chargeable weight (volumetric KG)
 * compared against actual cargo volume & gross weight.
 */
export const chargeableWeightRule: AuditRule = {
  id: 'R7_CHARGEABLE_WEIGHT',
  category: 'weight_volume',
  evaluate(ctx: AuditContext): AuditFinding[] {
    const metrics = computeChargeableMetrics(ctx.shipment)
    if (!metrics) return []

    const findings: AuditFinding[] = []
    const { settlementCurrency } = ctx.shipment
    const targetUnit = metrics.mode === 'LCL' ? 'per_cbm' : 'per_kg'
    const tolPct = ctx.ruleThresholds?.chargeableWeightTolerancePct ?? 2
    const toleranceFactor = 1 + Math.max(0, tolPct) / 100

    for (const line of ctx.lines) {
      const { item } = line
      if (item.unit !== targetUnit) continue
      if (item.quantity <= metrics.expectedChargeableQty * toleranceFactor) continue

      const excessQty = Number((item.quantity - metrics.expectedChargeableQty).toFixed(3))
      const excessPct = Math.round(
        ((item.quantity - metrics.expectedChargeableQty) / metrics.expectedChargeableQty) * 100,
      )
      const overchargeOrigMinor = multiplyMinorByQuantity(line.unitPriceMinor, excessQty)
      const overchargeSettlementMinor = convertMinorCurrency(
        overchargeOrigMinor,
        item.currency,
        settlementCurrency,
        line.effectiveFxRate,
      )

      findings.push({
        id: `R7_CW_${item.id}`,
        ruleId: this.id,
        category: 'weight_volume',
        severity: excessPct >= 10 ? 'error' : 'warning',
        lineItemId: item.id,
        titleZh:
          metrics.mode === 'LCL'
            ? `拼箱计费方 (CBM/RT) 疑似虚报 (+${excessPct}%)`
            : metrics.mode === 'EXPRESS'
              ? `国际快递计费重 (CW) 疑似虚报 (+${excessPct}%)`
              : `空运计费重 (CW) 疑似虚报 (+${excessPct}%)`,
        titleEn:
          metrics.mode === 'LCL'
            ? `Inflated LCL Chargeable Volume (+${excessPct}%)`
            : metrics.mode === 'EXPRESS'
              ? `Inflated Express Chargeable Weight (+${excessPct}%)`
              : `Inflated Air Chargeable Weight (+${excessPct}%)`,
        detailZh: `按实测 ${metrics.actualVolumeCbm} CBM / ${metrics.actualGrossWeightKg} KG（计泡比 1:${metrics.ratioKgPerCbm}）核算，标准计费量应为 ${metrics.expectedChargeableQty} ${metrics.unitLabel}，但「${item.rawName}」按 ${item.quantity} ${metrics.unitLabel} 收费，多计 ${excessQty} ${metrics.unitLabel}（多收 ${formatMoney(overchargeSettlementMinor, settlementCurrency)}）。`,
        detailEn: `Based on ${metrics.actualVolumeCbm} CBM / ${metrics.actualGrossWeightKg} KG (ratio 1:${metrics.ratioKgPerCbm}), expected chargeable quantity is ${metrics.expectedChargeableQty} ${metrics.unitLabel}, but "${item.rawName}" bills ${item.quantity} ${metrics.unitLabel} (+${excessQty} ${metrics.unitLabel}, overcharging ${formatMoney(overchargeSettlementMinor, settlementCurrency)}).`,
        disputedAmountMinor: Math.max(0, overchargeSettlementMinor),
        evidence: {
          expectedChargeableQty: metrics.expectedChargeableQty,
          billedQty: item.quantity,
          excessQty,
          excessPct,
          ratioKgPerCbm: metrics.ratioKgPerCbm,
        },
      })
    }

    return findings
  },
}
