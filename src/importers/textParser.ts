import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
import type { BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import { normalizeFullWidthText } from './textNormalize'

export interface ParsedChargeDraft {
  id: string
  rawName: string
  canonicalId: string | null
  currency: CurrencyCode
  unitPrice: number
  quantity: number
  unit: BillingUnit
  billedAmount: number
  billedFxRate?: number
  sourceLine: string
}

export interface TextParseOptions {
  defaultCurrency?: CurrencyCode
  shipment?: Partial<Pick<ShipmentContext, 'transportMode' | 'containerCount' | 'blCount' | 'volumeCbm' | 'settlementCurrency'>>
  rulesPack?: RulesPack
}

const CURRENCY_PATTERNS: Array<{ code: CurrencyCode; re: RegExp }> = [
  { code: 'USD', re: /(?:US\$|USD|\$|美金|美元|刀)/i },
  { code: 'EUR', re: /(?:EUR|€|欧元)/i },
  { code: 'GBP', re: /(?:GBP|£|英镑)/i },
  { code: 'HKD', re: /(?:HK\$|HKD|港币)/i },
  { code: 'JPY', re: /(?:JPY|日元)/i },
  { code: 'CNY', re: /(?:CNY|RMB|¥|￥|人民币|元)/i },
]

const UNIT_PATTERNS: Array<{ unit: BillingUnit; re: RegExp }> = [
  { unit: 'per_bl', re: /(?:\/\s*(?:BL|B\/L|BILL|SET|DOC|票|提单)|PER\s*B\/?L|按票|每票)/i },
  { unit: 'per_container', re: /(?:\/\s*(?:CNTR|CTR|CONT|TEU|FEU|20GP|40GP|40HQ|40RF|45HQ|BOX|柜|箱)|PER\s*C(?:NTR|ONTAINER)|按柜|每柜|按箱)/i },
  { unit: 'per_cbm', re: /(?:\/\s*(?:CBM|RT|W\/M|方|立方)|PER\s*(?:CBM|RT)|按方|每方)/i },
  { unit: 'per_kg', re: /(?:\/\s*(?:KG|KGS|公斤)|PER\s*KG|按公斤)/i },
  { unit: 'per_day', re: /(?:\/\s*(?:DAY|D|天)|PER\s*DAY|按天|每天)/i },
  { unit: 'per_shipment', re: /(?:\/\s*(?:SHPT|SHIPMENT|批)|PER\s*SHIPMENT|按整票)/i },
  { unit: 'percentage', re: /(?:\d+(?:\.\d+)?\s*%|按比例|费率)/i },
]

function detectCurrency(text: string, fallback: CurrencyCode): CurrencyCode {
  for (const { code, re } of CURRENCY_PATTERNS) {
    if (re.test(text)) return code
  }
  return fallback
}

function detectUnit(text: string): BillingUnit | null {
  for (const { unit, re } of UNIT_PATTERNS) {
    if (re.test(text)) return unit
  }
  return null
}

function parseNumberToken(token: string): number | null {
  let cleaned = token.replaceAll(',', '').trim()
  if (!cleaned) return null
  if (/^\([\d.]+\)$/.test(cleaned)) {
    cleaned = `-${cleaned.slice(1, -1)}`
  }
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : null
}

function inferDefaultUnitAndQty(
  canonicalUnitFcl: BillingUnit | undefined,
  canonicalUnitLcl: BillingUnit | undefined,
  explicitUnit: BillingUnit | null,
  explicitQty: number | null,
  shipment?: TextParseOptions['shipment'],
): { unit: BillingUnit; quantity: number } {
  const mode = shipment?.transportMode ?? 'FCL'
  const unit =
    explicitUnit ??
    (mode === 'LCL' ? canonicalUnitLcl : canonicalUnitFcl) ??
    'per_bl'

  if (explicitQty !== null && explicitQty > 0) {
    return { unit, quantity: explicitQty }
  }

  if (unit === 'per_container') {
    return { unit, quantity: Math.max(1, shipment?.containerCount ?? 1) }
  }
  if (unit === 'per_cbm') {
    return { unit, quantity: Math.max(1, shipment?.volumeCbm ?? 1) }
  }
  if (unit === 'per_bl') {
    return { unit, quantity: Math.max(1, shipment?.blCount ?? 1) }
  }
  return { unit, quantity: 1 }
}

function parseTsvLine(
  line: string,
  index: number,
  normalizer: ChargeNormalizer,
  options: TextParseOptions,
): ParsedChargeDraft | null {
  const normalizedLine = normalizeFullWidthText(line)
  const cells = normalizedLine.split('\t').map((c) => c.trim())
  if (cells.length < 2) return null

  const firstCell = cells[0] ?? ''
  if (!firstCell) return null

  // Skip obvious header rows
  if (/^(?:费用|项目|charge|item|description|名称|序号|#)/i.test(firstCell) && !/\d/.test(cells.slice(1).join(''))) {
    return null
  }

  const defaultCurrency = options.defaultCurrency ?? options.shipment?.settlementCurrency ?? 'CNY'
  const rawName = firstCell
  const rest = cells.slice(1)
  const joinedRest = rest.join(' ')

  const currency = detectCurrency(joinedRest, defaultCurrency)
  const explicitUnit = detectUnit(joinedRest)

  const numbers: number[] = []
  let pctRate: number | null = null
  for (const cell of rest) {
    const pctCell = /^(\d+(?:\.\d+)?)\s*%$/.exec(cell.trim())
    if (pctCell && pctRate === null) {
      pctRate = parseNumberToken(pctCell[1]!)
      continue
    }
    // Strip currency symbols / unit suffixes to inspect pure numbers (including accounting negatives `(250.00)`)
    const stripped = cell
      .replace(/(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|\$|€|£|¥|￥|元|刀|美金)/gi, '')
      .replace(/\/.*$/, '')
      .trim()
    if (/^(?:-?[\d,]+(?:\.\d+)?|\([\d,]+(?:\.\d+)?\))$/.test(stripped)) {
      const n = parseNumberToken(stripped)
      if (n !== null) numbers.push(n)
    }
  }

  if (pctRate !== null && numbers.length > 0) {
    const normalized = normalizer.normalize(rawName)
    return {
      id: `paste-${index + 1}`,
      rawName,
      canonicalId: normalized.canonicalId,
      currency,
      unitPrice: pctRate,
      quantity: 1,
      unit: 'percentage',
      billedAmount: numbers[0]!,
      billedFxRate:
        numbers.length >= 2 &&
        numbers[1]! > 0 &&
        numbers[1]! < 30 &&
        currency !== (options.shipment?.settlementCurrency ?? 'CNY')
          ? numbers[1]
          : undefined,
      sourceLine: line,
    }
  }

  if (numbers.length === 0) return null

  const normalized = normalizer.normalize(rawName)
  let unitPrice = numbers[0]!
  let explicitQty: number | null = null
  let billedAmount: number | null = null
  let billedFxRate: number | undefined

  if (numbers.length === 1) {
    unitPrice = numbers[0]!
  } else if (numbers.length === 2) {
    // Could be [unitPrice, qty] or [unitPrice, total]
    const n0 = numbers[0]!
    const n1 = numbers[1]!
    if (n1 > 0 && n1 <= 50 && n0 > n1) {
      unitPrice = n0
      explicitQty = n1
    } else {
      unitPrice = n0
      billedAmount = n1
    }
  } else if (numbers.length >= 3) {
    // Typical Excel copy: [unitPrice, qty, amount, (optional fx)]
    unitPrice = numbers[0]!
    explicitQty = numbers[1]!
    billedAmount = numbers[2]!
    if (numbers.length >= 4 && numbers[3]! > 0 && numbers[3]! < 30 && currency !== (options.shipment?.settlementCurrency ?? 'CNY')) {
      billedFxRate = numbers[3]
    }
  }

  const { unit, quantity } = inferDefaultUnitAndQty(
    normalized.entry?.expectedUnitFcl,
    normalized.entry?.expectedUnitLcl,
    explicitUnit,
    explicitQty,
    options.shipment,
  )

  const computedAmount = fromMinor(
    multiplyMinorByQuantity(toMinor(unitPrice, currency), quantity),
    currency,
  )

  return {
    id: `paste-${index + 1}`,
    rawName,
    canonicalId: normalized.canonicalId,
    currency,
    unitPrice,
    quantity,
    unit,
    billedAmount: billedAmount ?? computedAmount,
    billedFxRate,
    sourceLine: line,
  }
}

function parseFreeformSegment(
  segment: string,
  index: number,
  normalizer: ChargeNormalizer,
  options: TextParseOptions,
): ParsedChargeDraft | null {
  const trimmed = segment.trim()
  if (!trimmed) return null
  const normalizedSegment = normalizeFullWidthText(trimmed)

  const defaultCurrency = options.defaultCurrency ?? options.shipment?.settlementCurrency ?? 'CNY'

  // Extract optional FX rate: "@7.45" or "汇率7.45" or "FX 7.45"
  let work = normalizedSegment
  let billedFxRate: number | undefined
  const fxMatch = /(?:@|汇率\s*[:：]?\s*|FX\s*[:：]?\s*)(\d+(?:\.\d+)?)/i.exec(work)
  if (fxMatch) {
    const fx = parseNumberToken(fxMatch[1]!)
    if (fx !== null && fx > 0) billedFxRate = fx
    work = work.replace(fxMatch[0], ' ')
  }

  // Extract optional percentage rate (e.g. "0.85%" insurance, "25%" FSC, "6%" VAT)
  let pctRate: number | null = null
  const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(work)
  if (pctMatch) {
    const parsedPct = parseNumberToken(pctMatch[1]!)
    if (parsedPct !== null && parsedPct > 0) {
      pctRate = parsedPct
      work = work.replace(pctMatch[0], ' ')
    }
  }

  // Extract explicit billed total if "= 3450" appears
  let explicitTotal: number | null = null
  const eqMatch = /=\s*(?:US\$|USD|CNY|RMB|EUR|GBP|¥|￥|\$|€|£)?\s*(-?[\d,]+(?:\.\d+)?|\([\d,]+(?:\.\d+)?\))/i.exec(work)
  if (eqMatch) {
    explicitTotal = parseNumberToken(eqMatch[1]!)
    work = work.replace(eqMatch[0], ' ')
  }

  // Extract explicit multiplier: "x3", "* 6.5", "×3", "x 3柜"
  let explicitQty: number | null = null
  const qtyMatch = /(?:[xX×*])\s*(\d+(?:\.\d+)?)\s*(?:个?柜|票|BL|CBM|方|KG|天|CNTR)?/i.exec(work)
  if (qtyMatch) {
    explicitQty = parseNumberToken(qtyMatch[1]!)
    work = work.replace(qtyMatch[0], ' ')
  }

  const currency = detectCurrency(normalizedSegment, defaultCurrency)
  const explicitUnit = pctRate !== null ? 'percentage' : detectUnit(work)

  // Find price number (skipping container size tokens like 40HQ, 20GP, 10+2; supports negative/parenthesized credit lines)
  const sanitizedForPrice = work
    .replace(/\b(?:20GP|40GP|40HQ|40HC|40RF|45HQ)\b/gi, ' ')
    .replace(/10\+2/g, ' ')

  const priceMatch = /(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|\$|€|£|¥|￥)?\s*(\([\d,]+(?:\.\d+)?\)|(?<!\w)-[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?)\s*(?:元|刀|美金|美元|欧元|RMB|CNY|USD|EUR)?/i.exec(
    sanitizedForPrice,
  )
  if (!priceMatch && !(pctRate !== null && explicitTotal !== null)) return null

  const parsedAmountOrPrice = priceMatch ? parseNumberToken(priceMatch[1]!) : explicitTotal
  if (parsedAmountOrPrice === null || parsedAmountOrPrice === 0) return null

  // Extract charge name by removing price, currency, and unit markers
  let rawName = (priceMatch ? sanitizedForPrice.replace(priceMatch[0], ' ') : sanitizedForPrice)
    .replace(/(?:\/\s*(?:BL|B\/L|CNTR|CTR|CONT|CBM|RT|KG|DAY|票|提单|柜|箱|方|天)|PER\s*(?:B\/?L|CNTR|CONTAINER|CBM|KG|DAY|SHIPMENT))/gi, ' ')
    .replace(/(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|\$|€|£|¥|￥|美金|美元|人民币|元|刀)/gi, ' ')
    .replace(/^[\d一二三四五六七八九十]+[.、)\s]+/, '')
    .replace(/[:：\-—]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!rawName) return null
  // Ignore pure header prefixes like "40HQ 盐田-LA" if separated by colon
  if (rawName.includes(':') || rawName.includes('：')) {
    const parts = rawName.split(/[:：]/)
    const lastNonEmpty = [...parts].reverse().find((p) => p.trim().length > 0)
    if (lastNonEmpty) rawName = lastNonEmpty.trim()
  }

  const normalized = normalizer.normalize(rawName)
  if (pctRate !== null) {
    const totalAmt = explicitTotal ?? parsedAmountOrPrice
    return {
      id: `paste-${index + 1}`,
      rawName,
      canonicalId: normalized.canonicalId,
      currency,
      unitPrice: pctRate,
      quantity: 1,
      unit: 'percentage',
      billedAmount: totalAmt,
      billedFxRate,
      sourceLine: trimmed,
    }
  }

  const unitPrice = parsedAmountOrPrice
  const { unit, quantity } = inferDefaultUnitAndQty(
    normalized.entry?.expectedUnitFcl,
    normalized.entry?.expectedUnitLcl,
    explicitUnit,
    explicitQty,
    options.shipment,
  )

  const computedAmount = fromMinor(
    multiplyMinorByQuantity(toMinor(unitPrice, currency), quantity),
    currency,
  )

  return {
    id: `paste-${index + 1}`,
    rawName,
    canonicalId: normalized.canonicalId,
    currency,
    unitPrice,
    quantity,
    unit,
    billedAmount: explicitTotal ?? computedAmount,
    billedFxRate,
    sourceLine: trimmed,
  }
}

/**
 * Parses unstructured WeChat/Email forwarder quotes, debit note text,
 * or tab-separated Excel clipboard rows into structured charge drafts 100% locally.
 */
export function parseFreightText(
  rawText: string,
  options: TextParseOptions = {},
): ParsedChargeDraft[] {
  const rulesPack = options.rulesPack ?? DEFAULT_RULES_PACK
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  const drafts: ParsedChargeDraft[] = []

  for (const line of lines) {
    if (line.includes('\t')) {
      const parsed = parseTsvLine(line, drafts.length, normalizer, options)
      if (parsed) drafts.push(parsed)
      continue
    }

    // Split single-line WeChat messages separated by Chinese/English commas or semicolons
    // Be careful not to split thousands separators inside numbers like "2,450" or "２，４５０"
    const segments = line.split(/[；;]|[,，](?![\d０-９]{3}(?![\d０-９]))/)
    for (const seg of segments) {
      const parsed = parseFreeformSegment(seg, drafts.length, normalizer, options)
      if (parsed) drafts.push(parsed)
    }
  }

  return drafts
}

export function draftsToBillItems(drafts: ParsedChargeDraft[], idPrefix = 'bill'): BillLineItem[] {
  return drafts.map((d, i) => ({
    id: `${idPrefix}-${Date.now()}-${i + 1}`,
    rawName: d.rawName,
    currency: d.currency,
    unitPrice: d.unitPrice,
    quantity: d.quantity,
    unit: d.unit,
    billedAmount: d.billedAmount,
    billedFxRate: d.billedFxRate,
  }))
}

export function draftsToQuoteItems(drafts: ParsedChargeDraft[], idPrefix = 'quote'): QuoteBaselineItem[] {
  return drafts.map((d, i) => ({
    id: `${idPrefix}-${Date.now()}-${i + 1}`,
    rawName: d.rawName,
    currency: d.currency,
    unitPrice: d.unitPrice,
    quantity: d.quantity,
    unit: d.unit,
  }))
}
