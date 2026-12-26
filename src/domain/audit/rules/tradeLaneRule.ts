import { formatMoney } from '@/domain/primitives/money'
import type { RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule, DestinationRegion } from '../types'

const REGION_META: Record<DestinationRegion, { zh: string; en: string }> = {
  US_WEST: { zh: '美西 (USWC)', en: 'US West Coast' },
  US_EAST: { zh: '美东 (USEC)', en: 'US East Coast' },
  EUROPE: { zh: '欧洲大陆 (EU)', en: 'Continental Europe (EU)' },
  UK: { zh: '英国 (UK)', en: 'United Kingdom' },
  CANADA: { zh: '加拿大 (CA)', en: 'Canada' },
  JAPAN: { zh: '日本 (JP)', en: 'Japan' },
  SE_ASIA: { zh: '东南亚 (SEA)', en: 'Southeast Asia' },
  AUSTRALIA: { zh: '澳新 (AU/NZ)', en: 'Australia / NZ' },
  MIDDLE_EAST: { zh: '中东 / 红海 (ME)', en: 'Middle East / Red Sea' },
  OTHER: { zh: '其他航线', en: 'Other Trade Lane' },
}

/** Ports in East/North China where carriers bill THC, NOT South China Pearl-River-Delta ORC. */
const THC_ONLY_EAST_NORTH_CN_PORTS = new Set(['CNSHA', 'CNNGB', 'CNTAO', 'CNTXG'])

/** Regions where Trans-Pacific / Intra-Asia / Oceania vessels do NOT transit the Red Sea / Suez Canal. */
const NON_RED_SEA_REGIONS = new Set<DestinationRegion>([
  'US_WEST',
  'CANADA',
  'JAPAN',
  'SE_ASIA',
  'AUSTRALIA',
])

/** Regions where EU Emissions Trading System (EU ETS) & FuelEU Maritime surcharges legitimately apply. */
const EU_ETS_APPLICABLE_REGIONS = new Set<DestinationRegion>(['EUROPE', 'UK'])

const SECURITY_FILING_ALLOWED_REGIONS: Record<
  string,
  { allowed: ReadonlySet<DestinationRegion>; expectedZh: string; expectedEn: string }
> = {
  ams_filing: {
    allowed: new Set(['US_WEST', 'US_EAST']),
    expectedZh: '美国航线 (美西/美东)',
    expectedEn: 'US routes (USWC/USEC)',
  },
  isf_filing: {
    allowed: new Set(['US_WEST', 'US_EAST']),
    expectedZh: '美国航线 (美西/美东)',
    expectedEn: 'US routes (USWC/USEC)',
  },
  ens_filing: {
    allowed: new Set(['EUROPE', 'UK']),
    expectedZh: '欧洲 / 英国航线',
    expectedEn: 'EU / UK routes',
  },
  aci_filing: {
    allowed: new Set(['CANADA']),
    expectedZh: '加拿大航线',
    expectedEn: 'Canada routes',
  },
  afr_filing: {
    allowed: new Set(['JAPAN']),
    expectedZh: '日本航线',
    expectedEn: 'Japan routes',
  },
}

/**
 * R12: Trade-Lane Geographic & Regulatory Coherence Auditor.
 * - 12a: Catches destination security filings billed on the wrong trade lane (e.g. US AMS on EU route, EU ENS on US route, JP AFR on non-Japan).
 * - 12b: Flags phantom Red Sea / War Risk Surcharges (WRS/ERS) billed on non-Suez routes (USWC / Japan / SE Asia / Australia).
 * - 12c: Flags South China Pearl-River-Delta ORC billed at THC-only East/North China ports (CNSHA / CNNGB / CNTAO / CNTXG).
 */
export const tradeLaneRule: AuditRule = {
  id: 'R12_TRADE_LANE_GEO_AUDIT',
  category: 'trade_lane',
  evaluate(ctx: AuditContext, _rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const { destinationRegion, originPortCode, settlementCurrency } = ctx.shipment

    for (const line of ctx.lines) {
      const cid = line.normalized.canonicalId
      if (!cid || line.billedSettlementMinor <= 0) continue

      // 12a. Destination regulatory security-filing route mismatch
      if (destinationRegion && destinationRegion !== 'OTHER') {
        const filingRule = SECURITY_FILING_ALLOWED_REGIONS[cid]
        if (filingRule && !filingRule.allowed.has(destinationRegion)) {
          const regionLabel = REGION_META[destinationRegion]
          findings.push({
            id: `R12_FILING_${line.item.id}`,
            ruleId: this.id,
            category: 'trade_lane',
            severity: 'error',
            lineItemId: line.item.id,
            titleZh: `跨航线错收安全申报费：「${line.item.rawName}」不适用于${regionLabel.zh}`,
            titleEn: `Wrong Trade-Lane Filing: "${line.item.rawName}" Not Applicable to ${regionLabel.en}`,
            detailZh: `本票发往「${regionLabel.zh}」，但账单收取了仅适用于「${filingRule.expectedZh}」的「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})。高度疑似货代套用错航线模板或张冠李戴，建议全额核减。`,
            detailEn: `Shipment destination is ${regionLabel.en}, yet "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) only applies to ${filingRule.expectedEn}. Likely template copy-paste error — dispute in full.`,
            disputedAmountMinor: line.billedSettlementMinor,
            evidence: {
              destinationRegion,
              chargeId: cid,
            },
          })
          continue
        }

        // 12b. Phantom Red Sea / War Risk Surcharge on non-Suez routes (USWC / Japan / SEA / AU)
        if (cid === 'wrs_surcharge' && NON_RED_SEA_REGIONS.has(destinationRegion)) {
          const regionLabel = REGION_META[destinationRegion]
          findings.push({
            id: `R12_WRS_${line.item.id}`,
            ruleId: this.id,
            category: 'trade_lane',
            severity: 'warning',
            lineItemId: line.item.id,
            titleZh: `非红海/苏伊士航线疑似虚收战争/红海附加费 (${regionLabel.zh})`,
            titleEn: `Suspicious Red Sea / War Risk Surcharge on Non-Suez Route (${regionLabel.en})`,
            detailZh: `发往「${regionLabel.zh}」的常规跨太平洋/亚洲近洋/澳新航线不经由红海与苏伊士运河，但账单收取「${line.item.rawName}」${formatMoney(line.billedSettlementMinor, settlementCurrency)}。请要求货代出示船东官方书面航线附加费通告，否则应全额拒付。`,
            detailEn: `Standard routes to ${regionLabel.en} do not transit the Red Sea / Suez Canal, yet "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) is billed. Demand official carrier notice or request full removal.`,
            disputedAmountMinor: line.billedSettlementMinor,
            evidence: {
              destinationRegion,
              chargeId: cid,
            },
          })
          continue
        }

        // 12d. Phantom EU ETS / FuelEU Maritime carbon surcharge billed on non-European routes
        if (cid === 'eu_ets_surcharge' && !EU_ETS_APPLICABLE_REGIONS.has(destinationRegion)) {
          const regionLabel = REGION_META[destinationRegion]
          findings.push({
            id: `R12_EU_ETS_${line.item.id}`,
            ruleId: this.id,
            category: 'trade_lane',
            severity: 'error',
            lineItemId: line.item.id,
            titleZh: `非欧线违规加收欧盟碳排放税 (EU ETS / FuelEU · ${regionLabel.zh})`,
            titleEn: `Phantom EU ETS / FuelEU Surcharge on Non-EU Route (${regionLabel.en})`,
            detailZh: `欧盟碳排放交易体系 (EU ETS) 与 FuelEU Maritime 仅适用于挂靠欧盟/欧洲经济区港口的航次；本票发往「${regionLabel.zh}」，不应收取「${line.item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})，建议全额核减。`,
            detailEn: `EU ETS and FuelEU Maritime surcharges apply only to voyages calling EU/EEA ports. This shipment is bound for ${regionLabel.en}, so "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) should be removed in full.`,
            disputedAmountMinor: line.billedSettlementMinor,
            evidence: {
              destinationRegion,
              chargeId: cid,
            },
          })
          continue
        }
      }

      // 12c. South China ORC billed at THC-only East/North China ports
      if (cid === 'origin_orc' && originPortCode && THC_ONLY_EAST_NORTH_CN_PORTS.has(originPortCode)) {
        findings.push({
          id: `R12_ORC_PORT_${line.item.id}`,
          ruleId: this.id,
          category: 'trade_lane',
          severity: 'warning',
          lineItemId: line.item.id,
          titleZh: `华东/华北口岸 (${originPortCode}) 异常收取华南专属 ORC`,
          titleEn: `South-China-Only ORC Billed at THC-Only Port (${originPortCode})`,
          detailZh: `ORC（原产地收货费）主要适用于华南珠三角及香港口岸；起运港 ${originPortCode} 常规仅收 THC。本账单收取「${line.item.rawName}」${formatMoney(line.billedSettlementMinor, settlementCurrency)}，请核查是否与 THC 混淆或重复收取。`,
          detailEn: `ORC is a South China (Pearl River Delta / HK) surcharge; ${originPortCode} normally uses THC only. Verify "${line.item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}) is not misapplied or overlapping THC.`,
          disputedAmountMinor: line.billedSettlementMinor,
          isAdvisory: true,
          evidence: {
            originPortCode,
            chargeId: cid,
          },
        })
      }
    }

    return findings
  },
}
