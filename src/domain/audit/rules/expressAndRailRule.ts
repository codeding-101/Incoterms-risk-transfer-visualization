import type { CurrencyCode, RulesPack } from '@/rules/types'
import { convertMinorCurrency, formatMoney } from '@/domain/primitives/money'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const EXPRESS_MARITIME_ONLY_IDS = new Set([
  'origin_thc',
  'origin_orc',
  'dest_thc',
  'vgm_fee',
  'seal_fee',
  'eir_fee',
  'ams_filing',
  'ens_filing',
  'isf_filing',
  'baf_surcharge',
  'lss_surcharge',
  'eu_ets_surcharge',
  'dest_pierpass',
  'dest_chassis',
])

const RAIL_MARITIME_ONLY_IDS = new Set([
  'origin_thc',
  'origin_orc',
  'dest_thc',
  'vgm_fee',
  'ams_filing',
  'ens_filing',
  'isf_filing',
  'baf_surcharge',
  'lss_surcharge',
  'eu_ets_surcharge',
  'wrs_surcharge',
  'dest_pierpass',
])

const EXPRESS_EVIDENCE_SURCHARGE_IDS = new Set([
  'express_remote_area',
  'express_oversize_ahs',
  'express_address_correction',
])

const FALLBACK_FROM_USD: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CNY: 7.15,
  HKD: 7.8,
  JPY: 152,
}

const EXPRESS_FSC_MAX_PCT = 30
const EXPRESS_DISBURSEMENT_MAX_USD = 35
const RAIL_TRANSSHIPMENT_MAX_USD_PER_CNTR = 450

function usdMinorToSettlement(
  usdMinor: number,
  settlementCurrency: CurrencyCode,
  benchmarkFxRates: Partial<Record<CurrencyCode, number>>,
): number {
  if (settlementCurrency === 'USD') return usdMinor
  const rate = benchmarkFxRates.USD ?? FALLBACK_FROM_USD[settlementCurrency]
  return convertMinorCurrency(usdMinor, 'USD', settlementCurrency, rate)
}

/**
 * R17: Cross-Border Express (DHL / FedEx / UPS) & China-Europe Railway Express (CR Express RAIL) Auditor.
 * - EXPRESS:
 *   17a. Express FSC (>30%) ceiling check against base courier freight.
 *   17b. Duty/Tax Disbursement Fee check (blocks fee with zero duty outlay or excessive markup).
 *   17c. Maritime/container fee blocker on door-to-door courier invoices.
 *   17d. Evidence checklist advisory for Remote Area (RAS), Oversize/AHS (>120cm / >30kg), and Address Correction.
 * - RAIL (China-Europe Railway Express):
 *   17e. Maritime-only surcharge blocker (LSS, BAF, EU ETS, THC/ORC, VGM, AMS/ENS, WRS) copied from sea templates.
 *   17f. Border gauge-change / transshipment ceiling check (> $450/container).
 */
export const expressAndRailRule: AuditRule = {
  id: 'R17_EXPRESS_AND_RAIL_AUDIT',
  category: 'express_rail',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const mode = ctx.shipment.transportMode
    if (mode !== 'EXPRESS' && mode !== 'RAIL') return []

    const findings: AuditFinding[] = []
    const { settlementCurrency, benchmarkFxRates } = ctx.shipment

    if (mode === 'EXPRESS') {
      const baseFreightMinor = ctx.lines
        .filter(
          (l) =>
            (l.normalized.canonicalId === 'express_freight' ||
              l.normalized.canonicalId === 'air_freight') &&
            l.billedSettlementMinor > 0,
        )
        .reduce((sum, l) => sum + l.billedSettlementMinor, 0)

      const totalDutyOutlayMinor = ctx.lines
        .filter(
          (l) =>
            l.normalized.canonicalId === 'import_duties_taxes' &&
            l.billedSettlementMinor > 0,
        )
        .reduce((sum, l) => sum + l.billedSettlementMinor, 0)

      for (const line of ctx.lines) {
        const cid = line.normalized.canonicalId
        if (!cid || line.billedSettlementMinor <= 0) continue

        // 17c. Maritime/port fees on door-to-door Express invoice
        if (EXPRESS_MARITIME_ONLY_IDS.has(cid)) {
          findings.push({
            id: `R17_EXP_MARITIME_${line.item.id}`,
            ruleId: this.id,
            category: 'express_rail',
            severity: 'error',
            lineItemId: line.item.id,
            titleZh: `国际快递账单违规加收海运/码头专属费（${line.item.rawName}）`,
            titleEn: `Maritime/Port Charge Billed on Express Courier Invoice (${line.item.rawName})`,
            detailZh: `本票为国际快递渠道（DHL/FedEx/UPS），不涉及集装箱码头或海运舱单操作，账单中的「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 属海运专属费，应全额核减。`,
            detailEn: `Shipment mode is International Express, which has no ocean terminal or maritime manifest charges. "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) should be credited in full.`,
            disputedAmountMinor: line.billedSettlementMinor,
            evidence: { mode: 'EXPRESS', chargeId: cid },
          })
          continue
        }

        // 17a. Express FSC > 30% ceiling
        if (cid === 'air_fsc') {
          if (line.item.unit === 'percentage' && line.item.unitPrice > EXPRESS_FSC_MAX_PCT) {
            const excessMinor = Math.round(
              (line.billedSettlementMinor * (line.item.unitPrice - EXPRESS_FSC_MAX_PCT)) /
                line.item.unitPrice,
            )
            findings.push({
              id: `R17_EXP_FSC_${line.item.id}`,
              ruleId: this.id,
              category: 'express_rail',
              severity: 'warning',
              lineItemId: line.item.id,
              titleZh: `快递燃油附加费率高于参考上限 (${line.item.unitPrice}% > ${EXPRESS_FSC_MAX_PCT}%)`,
              titleEn: `Express Fuel Surcharge Exceeds ${EXPRESS_FSC_MAX_PCT}% Reference (${line.item.unitPrice}%)`,
              detailZh: `「${line.item.rawName}」按 ${line.item.unitPrice}% 计费，超出主流快递常规月度燃油指数区间（≤${EXPRESS_FSC_MAX_PCT}%），建议核对 DHL/FedEx/UPS 当月官网指数并争取核减约 ${formatMoney(excessMinor, settlementCurrency)}。`,
              detailEn: `"${line.item.rawName}" applies ${line.item.unitPrice}% FSC (above ${EXPRESS_FSC_MAX_PCT}% reference ceiling; ~${formatMoney(excessMinor, settlementCurrency)} excess). Verify official monthly courier FSC table.`,
              disputedAmountMinor: Math.max(0, excessMinor),
              isAdvisory: true,
              evidence: { billedFscPct: line.item.unitPrice, capPct: EXPRESS_FSC_MAX_PCT },
            })
          } else if (baseFreightMinor > 0) {
            const impliedPct = Number(
              ((line.billedSettlementMinor / baseFreightMinor) * 100).toFixed(1),
            )
            if (impliedPct > EXPRESS_FSC_MAX_PCT) {
              const capMinor = Math.round((baseFreightMinor * EXPRESS_FSC_MAX_PCT) / 100)
              const excessMinor = Math.max(0, line.billedSettlementMinor - capMinor)
              findings.push({
                id: `R17_EXP_FSC_IMPLIED_${line.item.id}`,
                ruleId: this.id,
                category: 'express_rail',
                severity: 'warning',
                lineItemId: line.item.id,
                titleZh: `快递燃油费占基础运费 ${impliedPct}%（超出 ${EXPRESS_FSC_MAX_PCT}% 上限）`,
                titleEn: `Express FSC Equals ${impliedPct}% of Base Freight (> ${EXPRESS_FSC_MAX_PCT}%)`,
                detailZh: `「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 占基础快递运费达 ${impliedPct}%，请核查是否将偏远费/清关费错并入燃油基数（参考溢出约 ${formatMoney(excessMinor, settlementCurrency)}）。`,
                detailEn: `"${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) equals ${impliedPct}% of base courier freight (~${formatMoney(excessMinor, settlementCurrency)} above ${EXPRESS_FSC_MAX_PCT}%). Verify FSC calculation base.`,
                disputedAmountMinor: excessMinor,
                isAdvisory: true,
                evidence: { impliedFscPct: impliedPct, capPct: EXPRESS_FSC_MAX_PCT },
              })
            }
          }
          continue
        }

        // 17b. Duty/Tax Disbursement Fee audit
        if (cid === 'express_disbursement_fee') {
          if (totalDutyOutlayMinor === 0) {
            findings.push({
              id: `R17_EXP_DISB_NODUTY_${line.item.id}`,
              ruleId: this.id,
              category: 'express_rail',
              severity: 'error',
              lineItemId: line.item.id,
              titleZh: '账单无代缴关税明细却收取「关税垫付手续费」',
              titleEn: 'Duty Disbursement Fee Billed With Zero Tax/Duty Outlay on Invoice',
              detailZh: `本账单未列明任何实际代缴进口关税或增值税金额，却单独加收「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})。若实际未产生代垫税款或已由收件人直缴，应全额核减。`,
              detailEn: `No import duty or VAT outlay appears on this invoice, yet "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) was billed. Credit in full unless official customs tax receipt proves carrier outlay.`,
              disputedAmountMinor: line.billedSettlementMinor,
              evidence: { totalDutyOutlayMinor: 0 },
            })
          } else {
            const pctCapMinor = Math.round((totalDutyOutlayMinor * 3) / 100)
            const flatCapMinor = usdMinorToSettlement(
              EXPRESS_DISBURSEMENT_MAX_USD * 100,
              settlementCurrency,
              benchmarkFxRates,
            )
            const reasonableCapMinor = Math.max(pctCapMinor, flatCapMinor)
            if (line.billedSettlementMinor > reasonableCapMinor) {
              const excessMinor = line.billedSettlementMinor - reasonableCapMinor
              findings.push({
                id: `R17_EXP_DISB_HIGH_${line.item.id}`,
                ruleId: this.id,
                category: 'express_rail',
                severity: 'warning',
                lineItemId: line.item.id,
                titleZh: '快递关税垫付手续费高于行业标准上限（2%–3% 或 $35）',
                titleEn: 'Express Duty Disbursement Fee Exceeds Industry Ceiling (3% / $35)',
                detailZh: `「${line.item.rawName}」实收 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}，高于所垫税款 3% 或基准上限 ${formatMoney(reasonableCapMinor, settlementCurrency)}，建议申请核减约 ${formatMoney(excessMinor, settlementCurrency)}。`,
                detailEn: `"${line.item.rawName}" bills ${formatMoney(line.billedSettlementMinor, settlementCurrency)}, exceeding the greater of 3% of tax outlay or ${formatMoney(reasonableCapMinor, settlementCurrency)} (~${formatMoney(excessMinor, settlementCurrency)} excess).`,
                disputedAmountMinor: excessMinor,
                isAdvisory: true,
                evidence: { reasonableCapMinor },
              })
            }
          }
          continue
        }

        // 17d. Evidence checklist for RAS / Oversize AHS / Address Correction
        if (EXPRESS_EVIDENCE_SURCHARGE_IDS.has(cid)) {
          const hintZh =
            cid === 'express_remote_area'
              ? '请核对收件邮编是否确在 DHL/FedEx/UPS 官方偏远地区列表内，并索取官方截图佐证。'
              : cid === 'express_oversize_ahs'
                ? '请核查单件最长边是否超过 120cm、次长边 >76cm 或单件实重 >30kg（DHL/FedEx AHS 触发线），否则可申诉豁免。'
                : '请核查原始面单邮编/门牌是否准确，非寄件人错填地址导致的更正费应予免除。'
          const hintEn =
            cid === 'express_remote_area'
              ? 'Verify destination postal code against official carrier Remote Area PDF before approving.'
              : cid === 'express_oversize_ahs'
                ? 'Verify carton longest side (>120cm), second side (>76cm), or piece weight (>30kg) meets carrier AHS triggers.'
                : 'Verify original waybill address accuracy; carrier-induced address corrections should be waived.'
          findings.push({
            id: `R17_EXP_VERIFY_${line.item.id}`,
            ruleId: this.id,
            category: 'express_rail',
            severity: 'advisory',
            lineItemId: line.item.id,
            titleZh: `快递高频争议附加费待凭据核验（${line.item.rawName}）`,
            titleEn: `Verify Supporting Proof for Express Surcharge (${line.item.rawName})`,
            detailZh: `「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 属于快递账单高频争议附加费。${hintZh}`,
            detailEn: `"${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) is a frequently disputed courier surcharge. ${hintEn}`,
            disputedAmountMinor: line.billedSettlementMinor,
            isAdvisory: true,
            evidence: { chargeId: cid },
          })
        }
      }

      return findings
    }

    // RAIL mode: China-Europe Railway Express (CR Express)
    const transshipCapPerCntrMinor = usdMinorToSettlement(
      RAIL_TRANSSHIPMENT_MAX_USD_PER_CNTR * 100,
      settlementCurrency,
      benchmarkFxRates,
    )

    for (const line of ctx.lines) {
      const cid = line.normalized.canonicalId
      if (!cid || line.billedSettlementMinor <= 0) continue

      // 17e. Maritime-only surcharge copied onto CR Express Rail bill
      if (RAIL_MARITIME_ONLY_IDS.has(cid)) {
        findings.push({
          id: `R17_RAIL_MARITIME_${line.item.id}`,
          ruleId: this.id,
          category: 'express_rail',
          severity: 'error',
          lineItemId: line.item.id,
          titleZh: `中欧班列铁路账单误收海运专属费（${line.item.rawName}）`,
          titleEn: `Maritime-Only Surcharge Billed on Rail Shipment (${line.item.rawName})`,
          detailZh: `本票运输形态为中欧班列铁路（RAIL），不适用海运低硫燃油 (LSS/BAF)、欧盟海运碳税 (EU ETS)、海港 THC/ORC、VGM 或海运反恐舱单费。账单中「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)}) 疑似沿用海运模板错收，应全额核减。`,
          detailEn: `Shipment moves via Railway Express (RAIL), where ocean-only surcharges (LSS/BAF, EU ETS Maritime, port THC/ORC, VGM, AMS/ENS, Red Sea WRS) do not apply. Credit "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) in full.`,
          disputedAmountMinor: line.billedSettlementMinor,
          evidence: { mode: 'RAIL', chargeId: cid },
        })
        continue
      }

      // 17f. Border gauge-change / transshipment ceiling check
      if (cid === 'rail_border_transshipment' && line.item.quantity > 0) {
        const expectedCapMinor = transshipCapPerCntrMinor * Math.max(1, line.item.quantity)
        if (line.billedSettlementMinor > expectedCapMinor) {
          const excessMinor = line.billedSettlementMinor - expectedCapMinor
          findings.push({
            id: `R17_RAIL_TRANSSHIP_${line.item.id}`,
            ruleId: this.id,
            category: 'express_rail',
            severity: 'warning',
            lineItemId: line.item.id,
            titleZh: '口岸换装/宽准轨转运费高于常规班列基准区间',
            titleEn: 'Rail Border Transshipment Fee Exceeds Reference Ceiling ($450/cntr)',
            detailZh: `「${line.item.rawName}」实收 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}，高于口岸宽准轨常规换装参考上限 ${formatMoney(expectedCapMinor, settlementCurrency)}（按 $${RAIL_TRANSSHIPMENT_MAX_USD_PER_CNTR}/柜），建议核查班列平台公告价并争取核减约 ${formatMoney(excessMinor, settlementCurrency)}。`,
            detailEn: `"${line.item.rawName}" bills ${formatMoney(line.billedSettlementMinor, settlementCurrency)}, above the $${RAIL_TRANSSHIPMENT_MAX_USD_PER_CNTR}/container reference ceiling (${formatMoney(expectedCapMinor, settlementCurrency)}; ~${formatMoney(excessMinor, settlementCurrency)} excess).`,
            disputedAmountMinor: excessMinor,
            isAdvisory: true,
            evidence: { expectedCapMinor },
          })
        }
      }
    }

    return findings
  },
}
