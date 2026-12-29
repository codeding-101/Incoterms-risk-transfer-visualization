import type { IncotermCode } from '@/rules/types'
import type { DestinationRegion, ShipmentContext } from '@/domain/audit/types'
import { normalizeFullWidthText } from './textNormalize'
import type { ParsedSheet } from './tabularTypes'

export interface ExtractedDebitNoteMetadata {
  shipmentRef?: string
  forwarderName?: string
  incoterm?: IncotermCode
  transportMode?: ShipmentContext['transportMode']
  containerSize?: ShipmentContext['containerSize']
  containerCount?: number
  originPortCode?: string
  destinationRegion?: DestinationRegion
  volumeCbm?: number
  actualGrossWeightKg?: number
  detectedCount: number
}

const ORIGIN_PORT_RULES: Array<{ code: string; re: RegExp }> = [
  { code: 'CNSHA', re: /\bCNSHA\b|\bSHANGHAI\b|上海港?/i },
  { code: 'CNNGB', re: /\bCNNGB\b|\bNINGBO\b|宁波港?/i },
  { code: 'CNSZX', re: /\bCNSZX\b|\bSHENZHEN\b|\bYANTIAN\b|\bSHEKOU\b|深圳港?|盐田|蛇口/i },
  { code: 'CNTAO', re: /\bCNTAO\b|\bQINGDAO\b|青岛港?/i },
  { code: 'CNTXG', re: /\bCNTXG\b|\bTIANJIN\b|\bXINGANG\b|天津港?|新港/i },
  { code: 'CNXMN', re: /\bCNXMN\b|\bXIAMEN\b|厦门港?/i },
  { code: 'CNGZU', re: /\bCNGZU\b|\bGUANGZHOU\b|\bNANSHA\b|广州港?|南沙/i },
  { code: 'HKHKG', re: /\bHKHKG\b|\bHONG\s*KONG\b|香港/i },
  { code: 'TWKHH', re: /\bTWKHH\b|\bKAOHSIUNG\b|高雄/i },
  { code: 'VNSGN', re: /\bVNSGN\b|\bHO\s*CHI\s*MINH\b|\bCAT\s*LAI\b|胡志明/i },
  { code: 'VNHPH', re: /\bVNHPH\b|\bHAIPHONG\b|海防/i },
  { code: 'MYPKG', re: /\bMYPKG\b|\bPORT\s*KLANG\b|巴生/i },
  { code: 'THLCH', re: /\bTHLCH\b|\bLAEM\s*CHABANG\b|林查班/i },
]

const DEST_REGION_RULES: Array<{ region: DestinationRegion; re: RegExp }> = [
  {
    region: 'US_WEST',
    re: /\b(?:USLAX|USLGB|USOAK|USSEA|USTIW|LOS\s*ANGELES|LONG\s*BEACH|OAKLAND|SEATTLE|TACOMA|USWC)\b|洛杉矶|长滩|美西/i,
  },
  {
    region: 'US_EAST',
    re: /\b(?:USNYC|USSAV|USHOU|USCHS|USMIA|USORF|NEW\s*YORK|SAVANNAH|HOUSTON|CHARLESTON|MIAMI|NORFOLK|USEC)\b|纽约|萨凡纳|休斯顿|美东/i,
  },
  {
    region: 'EUROPE',
    re: /\b(?:NLRTM|DEHAM|BEANR|FRLEH|ITGOA|ROTTERDAM|HAMBURG|ANTWERP|LE\s*HAVRE|GENOA|BREMERHAVEN)\b|鹿特丹|汉堡|安特卫普|欧洲/i,
  },
  {
    region: 'UK',
    re: /\b(?:GBFXT|GBSOU|GBLGP|FELIXSTOWE|SOUTHAMPTON|LONDON\s*GATEWAY)\b|菲力斯托|英国/i,
  },
  {
    region: 'CANADA',
    re: /\b(?:CAVAN|CAPRR|CAMTR|VANCOUVER|PRINCE\s*RUPERT|TORONTO|MONTREAL)\b|温哥华|多伦多|蒙特利尔|加拿大/i,
  },
  {
    region: 'JAPAN',
    re: /\b(?:JPTYO|JPOSA|JPYOK|JPUKB|JPNGO|TOKYO|OSAKA|YOKOHAMA|KOBE|NAGOYA)\b|东京|大阪|横滨|神户|名古屋|日本/i,
  },
  {
    region: 'SE_ASIA',
    re: /\b(?:SGSIN|SINGAPORE|BANGKOK|JAKARTA|MANILA|SURABAYA|PENANG)\b|新加坡|曼谷|雅加达|马尼拉|东南亚/i,
  },
  {
    region: 'AUSTRALIA',
    re: /\b(?:AUSYD|AUMEL|AUBNE|NZAKL|SYDNEY|MELBOURNE|BRISBANE|AUCKLAND)\b|悉尼|墨尔本|布里斯班|奥克兰|澳新/i,
  },
  {
    region: 'MIDDLE_EAST',
    re: /\b(?:AEJEA|SADMM|SAJED|JEBEL\s*ALI|DUBAI|DAMMAM|JEDDAH|RIYADH)\b|迪拜|杰贝阿里|达曼|吉达|中东/i,
  },
]

const VALID_INCOTERMS = new Set<IncotermCode>([
  'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP',
])

/**
 * Deterministically scans letterhead / header rows above the charge table of a Debit Note
 * (Excel, CSV, or PDF) to auto-extract shipment context parameters with zero server calls.
 */
export function extractDebitNoteMetadata(
  sheet: ParsedSheet,
  headerRowIndex: number,
): ExtractedDebitNoteMetadata {
  const topLimit = headerRowIndex > 0 ? headerRowIndex : Math.min(sheet.rows.length, 6)
  const topRows = sheet.rows.slice(0, topLimit)
  const flatLines = topRows
    .map((r) => r.map((c) => normalizeFullWidthText(c).trim()).filter(Boolean).join(' '))
    .filter(Boolean)
  const combined = flatLines.join('\n')

  const result: ExtractedDebitNoteMetadata = { detectedCount: 0 }
  if (!combined) return result

  // 1. Shipment / B/L / AWB / SMGS / Waybill reference
  const blMatch =
    /(?:B\/?L\s*NO\.?|MBL\s*NO\.?|HBL\s*NO\.?|AWB\s*NO\.?|MAWB|SMGS\s*NO\.?|WAYBILL\s*NO\.?|JOB\s*NO\.?|REF\s*NO\.?|提单号|主单号|运单号|业务单号|工作号)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{3,28})/i.exec(
      combined,
    )
  if (blMatch?.[1]) {
    result.shipmentRef = blMatch[1].trim()
  }

  // 2. Forwarder letterhead (usually row 0-2 containing company keywords)
  for (const line of flatLines.slice(0, 3)) {
    if (/(?:FREIGHT|LOGISTICS|SHIPPING|FORWARDING|EXPRESS|CO\.?,?\s*LTD|物流|货代|国际货运|供应链)/i.test(line)) {
      const cleaned = line
        .replace(/[—–-]+\s*(?:DEBIT\s*NOTE|INVOICE|SOA|STATEMENT|对账单|费用清单|账单).*$/i, '')
        .replace(/(?:DEBIT\s*NOTE|INVOICE|对账单|账单)\s*$/i, '')
        .trim()
      if (cleaned.length >= 3 && cleaned.length <= 64) {
        result.forwarderName = cleaned
        break
      }
    }
  }

  // 3. Container count / size & transport mode (supports 2x40'HQ, 3*40RF, 1×20'GP, RAIL SMGS, EXPRESS DHL/FedEx/UPS)
  const isRail = /\b(?:SMGS|CR\s*EXPRESS|RAIL\s*FREIGHT|BLOCK\s*TRAIN)\b|中欧班列|铁路运单/i.test(
    combined,
  )
  const isExpress =
    /\b(?:DHL|FEDEX|UPS|TNT|ARAMEX|COURIER|EXPRESS\s*WAYBILL)\b|国际快递/i.test(combined)

  const cntrMatch =
    /(\d+)\s*[xX×*]\s*(20|40|45)\s*['"′]?\s*(GP|DC|FT|HQ|HC|RF|RH)\b/i.exec(combined)
  if (cntrMatch) {
    const qty = Math.max(1, Math.trunc(Number(cntrMatch[1])))
    const lenToken = cntrMatch[2]!
    const typeToken = cntrMatch[3]!.toUpperCase()
    result.transportMode = isRail ? 'RAIL' : 'FCL'
    result.containerCount = qty
    if (lenToken === '20') {
      result.containerSize = '20GP'
    } else if (typeToken === 'RF' || typeToken === 'RH') {
      result.containerSize = '40RF'
    } else if (lenToken === '40' && (typeToken === 'GP' || typeToken === 'DC' || typeToken === 'FT')) {
      result.containerSize = '40GP'
    } else {
      result.containerSize = '40HQ'
    }
  } else if (isRail) {
    result.transportMode = 'RAIL'
  } else if (isExpress) {
    result.transportMode = 'EXPRESS'
  } else if (/\b(?:AWB|MAWB|HAWB|AIR\s*FREIGHT|AIR\s*CARGO)\b|空运/i.test(combined)) {
    result.transportMode = 'AIR'
  } else if (/\bLCL\b|拼箱|散货/i.test(combined)) {
    result.transportMode = 'LCL'
    result.containerSize = 'LCL'
  }

  // 4. Incoterm 2020
  const termMatch = /\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/.exec(combined.toUpperCase())
  if (termMatch?.[1] && VALID_INCOTERMS.has(termMatch[1] as IncotermCode)) {
    result.incoterm = termMatch[1] as IncotermCode
  }

  // 5. Origin Port (POL)
  for (const rule of ORIGIN_PORT_RULES) {
    if (rule.re.test(combined)) {
      result.originPortCode = rule.code
      break
    }
  }

  // 6. Destination Trade Lane (POD)
  for (const rule of DEST_REGION_RULES) {
    if (rule.re.test(combined)) {
      result.destinationRegion = rule.region
      break
    }
  }

  // 7. Volume (CBM) & Gross Weight (KG)
  const cbmMatch = /(\d+(?:\.\d+)?)\s*(?:CBM|M3|立方米?)\b/i.exec(combined)
  if (cbmMatch?.[1]) {
    const cbm = Number(cbmMatch[1])
    if (Number.isFinite(cbm) && cbm > 0) result.volumeCbm = cbm
  }

  const kgMatch = /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:KGS?|公斤)\b/i.exec(combined)
  if (kgMatch?.[1]) {
    const kg = Number(kgMatch[1].replaceAll(',', ''))
    if (Number.isFinite(kg) && kg > 0) result.actualGrossWeightKg = kg
  }

  result.detectedCount = [
    result.shipmentRef,
    result.forwarderName,
    result.incoterm,
    result.transportMode,
    result.originPortCode,
    result.destinationRegion,
    result.volumeCbm,
    result.actualGrossWeightKg,
  ].filter((v) => v !== undefined).length

  return result
}
