import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
import type { ShipmentContext } from '@/domain/audit/types'
import type {
  ColumnMapping,
  ColumnRole,
  MappedRowPreview,
  MappedSheetResult,
  ParsedSheet,
} from './tabularTypes'

const HEADER_ROLE_RULES: Array<{ role: Exclude<ColumnRole, 'ignore'>; patterns: RegExp[] }> = [
  {
    role: 'blNo',
    patterns: [
      /^(?:提单号|提单|业务单号|工作号|进仓编号|委托编号|主单号|分单号|单号|运单号|提单\/运单号)$/i,
      /^(?:b\/?l\s*no\.?|mbl\s*no\.?|hbl\s*no\.?|mbl|hbl|job\s*no\.?|ref\s*no\.?|shipment\s*no\.?|awb\s*no\.?)$/i,
      /(?:提单号|业务单号|工作号|b\/?l\s*no|shipment\s*ref)/i,
    ],
  },
  {
    role: 'rawName',
    patterns: [
      /^(?:费用名称|费用项目|项目名称|品名|收费项目|科目|费用明细|费用)$/i,
      /^(?:charge|charge\s*name|charge\s*desc|description|item|fee\s*name|particulars|service)$/i,
      /(?:费用名|费用项|charge\s*description|fee\s*description)/i,
    ],
  },
  {
    role: 'billedSettlementAmount',
    patterns: [
      /(?:折合|本币|人民币合计|人民币金额|RMB金额|CNY金额|结算金额|本位币)/i,
      /(?:local\s*amount|settlement\s*amount|cny\s*amount|rmb\s*amount|amount\s*\((?:rmb|cny)\))/i,
    ],
  },
  {
    role: 'billedFxRate',
    patterns: [/^(?:汇率|结算汇率|折算汇率|fx|fx\s*rate|ex\.?\s*rate|exchange\s*rate|rate\s*of\s*exchange)$/i, /(?:汇率|exchange\s*rate|fx\s*rate)/i],
  },
  {
    role: 'currency',
    patterns: [/^(?:币种|币别|货币|ccy|curr|currency)$/i, /(?:币种|currency)/i],
  },
  {
    role: 'unitPrice',
    patterns: [/^(?:单价|费率|价格|unit\s*price|rate|price|tariff)$/i, /(?:单价|unit\s*price|unit\s*rate)/i],
  },
  {
    role: 'quantity',
    patterns: [/^(?:数量|件数|箱量|柜数|计费数量|qty|quantity|count|vol|volume|cbm)$/i, /(?:数量|quantity|qty)/i],
  },
  {
    role: 'unit',
    patterns: [/^(?:单位|计费单位|计费方式|unit|uom|basis|billing\s*unit|per)$/i, /(?:计费单位|billing\s*unit)/i],
  },
  {
    role: 'billedAmount',
    patterns: [
      /^(?:金额|原币金额|小计|实收金额|总价|应收金额|费用金额|amount|total|orig\.?\s*amount|subtotal|charges?)$/i,
      /(?:原币金额|总金额|total\s*amount|billed\s*amount|invoice\s*amount)/i,
    ],
  },
  {
    role: 'containerNo',
    patterns: [/^(?:柜号|箱号|集装箱号|cntr|container|container\s*no\.?)$/i, /(?:柜号|箱号|container\s*no)/i],
  },
]

const FOOTER_ROW_RE =
  /^(?:合计|总计|小计|总金额|应付合计|金额合计|开户行|银行账号|备注|说明|制单|审核|total|grand\s*total|sub\s*total|subtotal|balance\s*due|bank\s*details|remarks?|note\s*:)/i

function classifyHeaderCell(cell: string): ColumnRole {
  const cleaned = cell.replace(/\s+/g, ' ').trim()
  if (!cleaned) return 'ignore'
  for (const { role, patterns } of HEADER_ROLE_RULES) {
    if (patterns.some((re) => re.test(cleaned))) {
      return role
    }
  }
  return 'ignore'
}

/**
 * Scans the top rows of a sheet to automatically locate the header row and map columns.
 */
export function detectColumnMapping(sheet: ParsedSheet): ColumnMapping {
  const scanLimit = Math.min(sheet.rows.length, 15)
  let bestRowIndex = -1
  let bestScore = 0
  let bestMapping: Record<number, ColumnRole> = {}

  for (let r = 0; r < scanLimit; r++) {
    const row = sheet.rows[r] ?? []
    const mapping: Record<number, ColumnRole> = {}
    const usedRoles = new Set<ColumnRole>()
    let score = 0

    for (let c = 0; c < row.length; c++) {
      const role = classifyHeaderCell(row[c] ?? '')
      if (role !== 'ignore' && !usedRoles.has(role)) {
        mapping[c] = role
        usedRoles.add(role)
        // Give rawName and amount/unitPrice extra weight so real table headers win over letterhead lines
        score += role === 'rawName' || role === 'billedAmount' || role === 'unitPrice' ? 2 : 1
      }
    }

    if (score > bestScore) {
      bestScore = score
      bestRowIndex = r
      bestMapping = mapping
    }
  }

  // Fallback heuristic when a file has NO header row (e.g. headerless CSV or raw PDF table)
  if (bestScore < 2) {
    const fallback: Record<number, ColumnRole> = {}
    const sampleRow = sheet.rows.find((row) => row.filter((c) => c.trim() !== '').length >= 2)
    if (sampleRow) {
      fallback[0] = 'rawName'
      const numericCols: number[] = []
      for (let c = 1; c < sampleRow.length; c++) {
        const val = (sampleRow[c] ?? '').trim()
        if (/^(?:USD|CNY|RMB|EUR|GBP|HKD|JPY)$/i.test(val)) {
          fallback[c] = 'currency'
        } else if (/^[\$€£¥￥]?\s*-?[\d,]+(?:\.\d+)?$/.test(val)) {
          numericCols.push(c)
        }
      }
      if (numericCols.length === 1) {
        fallback[numericCols[0]!] = 'billedAmount'
      } else if (numericCols.length === 2) {
        fallback[numericCols[0]!] = 'unitPrice'
        fallback[numericCols[1]!] = 'billedAmount'
      } else if (numericCols.length >= 3) {
        fallback[numericCols[0]!] = 'unitPrice'
        fallback[numericCols[1]!] = 'quantity'
        fallback[numericCols[2]!] = 'billedAmount'
        if (numericCols.length >= 4) {
          fallback[numericCols[3]!] = 'billedFxRate'
        }
      }
    }
    return { headerRowIndex: -1, columns: fallback }
  }

  return { headerRowIndex: bestRowIndex, columns: bestMapping }
}

function parseCurrencyCell(text: string, fallback: CurrencyCode): CurrencyCode {
  const upper = text.toUpperCase()
  if (/(?:US\$|USD|\$|美金|美元)/.test(upper)) return 'USD'
  if (/(?:EUR|€|欧元)/.test(upper)) return 'EUR'
  if (/(?:GBP|£|英镑)/.test(upper)) return 'GBP'
  if (/(?:HK\$|HKD|港币)/.test(upper)) return 'HKD'
  if (/(?:JPY|日元)/.test(upper)) return 'JPY'
  if (/(?:CNY|RMB|¥|￥|人民币|元)/.test(upper)) return 'CNY'
  return fallback
}

function parseNumericCell(text: string): number | null {
  const trimmed = text.trim()
  // Support accounting parentheses negatives like "(250.00)" or "($120.50)"
  const isParenNeg = /^\(.*\)$/.test(trimmed)
  const cleaned = trimmed
    .replace(/^\(|\)$/g, '')
    .replace(/(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|\$|€|£|¥|￥|元|刀)/gi, '')
    .replaceAll(',', '')
    .trim()
  if (!cleaned) return null
  const match = /-?\d+(?:\.\d+)?/.exec(cleaned)
  if (!match) return null
  const num = Number(match[0])
  if (!Number.isFinite(num)) return null
  return isParenNeg && num > 0 ? -num : num
}

function parseUnitCell(text: string): BillingUnit | null {
  const upper = text.toUpperCase().trim()
  if (!upper) return null
  if (/(?:B\/?L|BILL|SET|DOC|票|提单|份)/.test(upper)) return 'per_bl'
  if (/(?:CNTR|CTR|CONT|TEU|FEU|20GP|40GP|40HQ|BOX|柜|箱)/.test(upper)) return 'per_container'
  if (/(?:CBM|RT|W\/M|方|立方)/.test(upper)) return 'per_cbm'
  if (/(?:KG|KGS|公斤)/.test(upper)) return 'per_kg'
  if (/(?:DAY|天|日)/.test(upper)) return 'per_day'
  if (/(?:SHPT|SHIPMENT|整票|批)/.test(upper)) return 'per_shipment'
  if (/%|PERCENT|比例/.test(upper)) return 'percentage'
  return null
}

/**
 * Applies a ColumnMapping to a ParsedSheet to produce validated BillLineItem[] and QuoteBaselineItem[].
 */
export function applyColumnMapping(
  sheet: ParsedSheet,
  mapping: ColumnMapping,
  options?: {
    shipment?: Partial<ShipmentContext>
    rulesPack?: RulesPack
  },
): MappedSheetResult {
  const rulesPack = options?.rulesPack ?? DEFAULT_RULES_PACK
  const shipment = options?.shipment
  const defaultCurrency: CurrencyCode = shipment?.settlementCurrency ?? 'CNY'
  const defaultUnit: BillingUnit = shipment?.transportMode === 'LCL' ? 'per_cbm' : 'per_bl'
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)

  const roleToCol = new Map<ColumnRole, number>()
  for (const [colStr, role] of Object.entries(mapping.columns)) {
    if (role !== 'ignore' && !roleToCol.has(role)) {
      roleToCol.set(role, Number(colStr))
    }
  }

  const getCell = (row: string[], role: ColumnRole): string => {
    const idx = roleToCol.get(role)
    if (idx === undefined) return ''
    return (row[idx] ?? '').trim()
  }

  const rows: MappedRowPreview[] = []
  const skippedRows: MappedSheetResult['skippedRows'] = []
  const startRow = mapping.headerRowIndex >= 0 ? mapping.headerRowIndex + 1 : 0
  const hasBlCol = roleToCol.has('blNo')
  let lastSeenBlNo: string | undefined

  for (let r = startRow; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? []
    const nonEmptyCells = row.map((c) => c.trim()).filter(Boolean)
    if (nonEmptyCells.length === 0) {
      skippedRows.push({ rowIndex: r, reason: 'empty' })
      continue
    }

    const firstText = nonEmptyCells[0] ?? ''
    const rawName = getCell(row, 'rawName')

    if (FOOTER_ROW_RE.test(rawName || firstText)) {
      skippedRows.push({ rowIndex: r, reason: 'footer' })
      // Reset merged B/L carry-over across subtotal / section footer rows
      lastSeenBlNo = undefined
      continue
    }

    if (!rawName) {
      // Carry forward B/L number if a section header row only specifies B/L
      const strayBl = hasBlCol ? getCell(row, 'blNo') : ''
      if (strayBl) lastSeenBlNo = strayBl
      skippedRows.push({ rowIndex: r, reason: 'no_name' })
      continue
    }

    // Detect currency from dedicated currency column, or inline symbol in price/amount cell
    const currencyRaw = getCell(row, 'currency')
    const unitPriceRaw = getCell(row, 'unitPrice')
    const billedAmountRaw = getCell(row, 'billedAmount')
    const settlementRaw = getCell(row, 'billedSettlementAmount')

    const currency = parseCurrencyCell(
      `${currencyRaw} ${unitPriceRaw} ${billedAmountRaw}`,
      defaultCurrency,
    )

    const parsedUnitPrice = parseNumericCell(unitPriceRaw)
    const parsedQty = parseNumericCell(getCell(row, 'quantity'))
    const parsedBilledAmount = parseNumericCell(billedAmountRaw)
    const parsedFx = parseNumericCell(getCell(row, 'billedFxRate'))
    const parsedSettlement = parseNumericCell(settlementRaw)

    if (parsedUnitPrice === null && parsedBilledAmount === null && parsedSettlement === null) {
      skippedRows.push({ rowIndex: r, reason: 'no_amount' })
      continue
    }

    const normalized = normalizer.normalize(rawName)
    const explicitUnit = parseUnitCell(getCell(row, 'unit'))
    const mode = shipment?.transportMode ?? 'FCL'
    const unit: BillingUnit =
      explicitUnit ??
      (mode === 'LCL'
        ? normalized.entry?.expectedUnitLcl
        : normalized.entry?.expectedUnitFcl) ??
      defaultUnit

    const quantity =
      parsedQty !== null && parsedQty > 0
        ? parsedQty
        : unit === 'per_container'
          ? Math.max(1, shipment?.containerCount ?? 1)
          : unit === 'per_cbm'
            ? Math.max(1, shipment?.volumeCbm ?? 1)
            : 1

    const unitPrice =
      parsedUnitPrice !== null
        ? parsedUnitPrice
        : parsedBilledAmount !== null
          ? Number((parsedBilledAmount / quantity).toFixed(4))
          : Number(((parsedSettlement ?? 0) / quantity).toFixed(4))

    const computedOrig = fromMinor(
      multiplyMinorByQuantity(toMinor(unitPrice, currency), quantity),
      currency,
    )
    const billedAmount = parsedBilledAmount ?? computedOrig

    const billedFxRate =
      parsedFx !== null && parsedFx > 0 && currency !== defaultCurrency ? parsedFx : undefined

    const containerNo = getCell(row, 'containerNo') || undefined
    const explicitBl = hasBlCol ? getCell(row, 'blNo') : ''
    if (explicitBl) lastSeenBlNo = explicitBl
    const blNo = explicitBl || (hasBlCol ? lastSeenBlNo : undefined)
    const id = `imp-${sheet.sourceType}-${r + 1}`

    rows.push({
      sourceRowIndex: r,
      canonicalId: normalized.canonicalId,
      item: {
        id,
        rawName,
        currency,
        unitPrice,
        quantity,
        unit,
        billedAmount,
        billedFxRate,
        billedSettlementAmount: parsedSettlement !== null ? parsedSettlement : undefined,
        containerNo,
        blNo,
      },
      quoteItem: {
        id: `q-${id}`,
        rawName,
        currency,
        unitPrice,
        quantity,
        unit,
      },
    })
  }

  return {
    rows,
    skippedRows,
    defaultCurrency,
    defaultUnit,
  }
}
