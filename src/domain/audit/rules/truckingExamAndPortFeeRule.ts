import type { CurrencyCode, RulesPack } from '@/rules/types'
import { convertMinorCurrency, formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const FALLBACK_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CNY: 7.15,
  HKD: 7.8,
  JPY: 152,
}

const DEFAULT_MAX_DROP_OFF_USD_PER_CNTR = 120
const DEFAULT_MAX_EXAM_USD = 450
const PASS_THROUGH_EXAM_IDS = new Set([
  'customs_exam_fee',
  'export_inspection',
  'fumigation_fee',
])

function usdToSettlementMinor(
  usdMajor: number,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  const usdMinor = Math.round(usdMajor * 100)
  if (settlementCurrency === 'USD') return usdMinor
  const fx = benchmarkFxRates.USD ?? FALLBACK_FROM_USD[settlementCurrency]
  return convertMinorCurrency(usdMinor, 'USD', settlementCurrency, fx)
}

/**
 * R20: Trucking Drop-Off/Waiting, Customs Exam Pass-Through Receipt & US PierPass Firewall.
 * - 20a: Hard-blocks LA/LB-only PierPass/TMF fees billed on explicitly non-US_WEST trade lanes.
 * - 20b: Hard-blocks full-container Drop-Off & Chassis fees on LCL/AIR/EXPRESS bills, and flags
 *        elevated FCL/RAIL Drop-Off fees exceeding configurable USD/container cap (default $120).
 * - 20c: Flags high-value pass-through Customs Exam / Inspection / Fumigation fees (> $450/cntr)
 *        requiring official customs exam notice & terminal/CIQ receipts.
 * - 20d: Prompts GPS & factory/terminal gate timestamp proof on Trucking Waiting / Layover fees.
 */
export const truckingExamAndPortFeeRule: AuditRule = {
  id: 'R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT',
  category: 'trucking_exam',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { shipment, lines } = ctx
    const ccy = shipment.settlementCurrency
    const mode = shipment.transportMode
    const isContainerMode = mode === 'FCL' || mode === 'RAIL'
    const cntrQty = Math.max(1, shipment.containerCount || 1)

    const maxDropOffUsd =
      ctx.ruleThresholds?.maxDropOffUsdPerCntr ?? DEFAULT_MAX_DROP_OFF_USD_PER_CNTR
    const maxExamUsd =
      ctx.ruleThresholds?.maxPassThroughExamUsd ?? DEFAULT_MAX_EXAM_USD

    for (const line of lines) {
      if (line.billedSettlementMinor <= 0) continue
      const cid = line.normalized.canonicalId
      if (!cid) continue

      // 20a. PierPass / TMF is strictly US West Coast (Los Angeles / Long Beach)
      if (
        cid === 'dest_pierpass' &&
        shipment.destinationRegion &&
        shipment.destinationRegion !== 'US_WEST'
      ) {
        findings.push({
          id: `R20_PIERPASS_NON_USWC_${line.item.id}`,
          ruleId: this.id,
          category: 'trucking_exam',
          severity: 'error',
          lineItemId: line.item.id,
          titleZh: `非美西航线违规加收 PierPass / TMF 费（当前航线：${shipment.destinationRegion}）`,
          titleEn: `US-West-Only PierPass / TMF Fee Billed on ${shipment.destinationRegion} Lane`,
          detailZh: `PierPass（TMF / 清洁卡车费）仅适用于美国加州洛杉矶/长滩港（USLAX / USLGB），本票目的航线为 ${shipment.destinationRegion}，账单中的「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, ccy)}) 属错套美西模板收费，应全额核减。`,
          detailEn: `PierPass / Traffic Mitigation Fee applies exclusively to Los Angeles & Long Beach (US_WEST). On a ${shipment.destinationRegion} shipment, "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, ccy)}) is erroneous and should be credited in full.`,
          disputedAmountMinor: line.billedSettlementMinor,
          evidence: {
            destinationRegion: shipment.destinationRegion,
            chargeId: cid,
          },
        })
        continue
      }

      // 20b. Container Drop-Off & Chassis checks
      if (cid === 'container_drop_off' || cid === 'dest_chassis') {
        if (!isContainerMode) {
          findings.push({
            id: `R20_NON_FCL_EQUIP_${line.item.id}`,
            ruleId: this.id,
            category: 'trucking_exam',
            severity: 'error',
            lineItemId: line.item.id,
            titleZh: `非整柜运输（${mode}）违规收取「${line.item.rawName}」`,
            titleEn: `Full-Container Drayage Fee (${line.item.rawName}) Billed on ${mode} Shipment`,
            detailZh: `本票为 ${mode}（非整柜集装箱运输），不涉及整柜拖车落箱或集装箱车架租赁，账单收取「${line.item.rawName}」${formatMoney(line.billedSettlementMinor, ccy)} 属明显错收，建议全额核减。`,
            detailEn: `Shipment mode is ${mode} (non-FCL/Rail), which does not incur full-container drop-off or chassis rental. "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, ccy)}) should be credited in full.`,
            disputedAmountMinor: line.billedSettlementMinor,
            evidence: { mode, chargeId: cid },
          })
          continue
        }

        if (cid === 'container_drop_off') {
          const capTotalMinor = usdToSettlementMinor(
            maxDropOffUsd * cntrQty,
            ccy,
            shipment.benchmarkFxRates,
          )
          if (line.billedSettlementMinor > capTotalMinor && capTotalMinor > 0) {
            const excessMinor = line.billedSettlementMinor - capTotalMinor
            findings.push({
              id: `R20_DROPOFF_HIGH_${line.item.id}`,
              ruleId: this.id,
              category: 'trucking_exam',
              severity: 'warning',
              lineItemId: line.item.id,
              titleZh: `整柜落箱费偏高（超出 $${maxDropOffUsd}/柜 参考上限）`,
              titleEn: `Elevated Container Drop-Off Fee (Exceeds $${maxDropOffUsd}/cntr Reference)`,
              detailZh: `「${line.item.rawName}」实收 ${formatMoney(line.billedSettlementMinor, ccy)}，高于 ${cntrQty} 柜常规落箱参考上限 ${formatMoney(capTotalMinor, ccy)}（溢价约 ${formatMoney(excessMinor, ccy)}）。请核实是否确因港区未开港导致被迫落箱并索要堆场落箱发票。`,
              detailEn: `"${line.item.rawName}" bills ${formatMoney(line.billedSettlementMinor, ccy)}, exceeding the ${cntrQty}-container reference ceiling of ${formatMoney(capTotalMinor, ccy)} (~${formatMoney(excessMinor, ccy)} excess). Request terminal yard drop-off receipt.`,
              disputedAmountMinor: excessMinor,
              isAdvisory: true,
              evidence: {
                capTotalMinor,
                maxDropOffUsd,
                containerCount: cntrQty,
              },
            })
          }
        }
        continue
      }

      // 20c. Pass-through Customs Exam / Inspection / Fumigation receipt gate
      if (PASS_THROUGH_EXAM_IDS.has(cid)) {
        const effectiveUnits = isContainerMode ? cntrQty : 1
        const capMinor = usdToSettlementMinor(
          maxExamUsd * effectiveUnits,
          ccy,
          shipment.benchmarkFxRates,
        )
        if (line.billedSettlementMinor > capMinor && capMinor > 0) {
          const excessMinor = line.billedSettlementMinor - capMinor
          findings.push({
            id: `R20_EXAM_RECEIPT_${line.item.id}`,
            ruleId: this.id,
            category: 'trucking_exam',
            severity: 'warning',
            lineItemId: line.item.id,
            titleZh: `查验 / 熏蒸实报实销金额偏高：需核验官方水单（超 $${maxExamUsd} 线）`,
            titleEn: `High Pass-Through Exam / Fumigation Fee (> $${maxExamUsd}): Receipt Audit Required`,
            detailZh: `「${line.item.rawName}」金额达 ${formatMoney(line.billedSettlementMinor, ccy)}（超出参考上限 ${formatMoney(capMinor, ccy)} 约 ${formatMoney(excessMinor, ccy)}）。海关查验/熏蒸属第三方实报实销项，付款前务必核对《海关查验通知书》、码头/熏蒸机构原始发票及掏箱明细，谨防加价代收。`,
            detailEn: `"${line.item.rawName}" bills ${formatMoney(line.billedSettlementMinor, ccy)} (~${formatMoney(excessMinor, ccy)} above $${maxExamUsd} reference). Customs exam & fumigation are strictly pass-through third-party costs — verify official exam notice & terminal/CIQ receipts before payment.`,
            disputedAmountMinor: excessMinor,
            isAdvisory: true,
            evidence: {
              chargeId: cid,
              capMinor,
              maxExamUsd,
            },
          })
        }
        continue
      }

      // 20d. Trucking Waiting Time / Driver Layover evidence gate
      if (cid === 'trucking_waiting') {
        findings.push({
          id: `R20_TRUCK_WAIT_${line.item.id}`,
          ruleId: this.id,
          category: 'trucking_exam',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `拖车压车 / 待时费需核验进出闸时间与免费装卸窗口`,
          titleEn: `Trucking Waiting / Layover Fee Requires GPS & Gate Timestamp Proof`,
          detailZh: `账单加收「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, ccy)})。行业惯例拖车含 3–4 小时免费装卸/排队时间，建议要求车队提供 GPS 轨迹、工厂签收单及港区进出闸时间戳核实超时原因，非货主原因导致的等待应予豁免。`,
          detailEn: `"${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, ccy)}) requires verification against standard 3–4h free loading/gate time. Request driver GPS logs and factory/terminal in-out timestamps before approving.`,
          disputedAmountMinor: line.billedSettlementMinor,
          isAdvisory: true,
          evidence: { chargeId: cid },
        })
      }
    }

    return findings
  },
}
