import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
import type { ShipmentContext } from '@/domain/audit/types'
import { normalizeFullWidthText } from './textNormalize'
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
      /(?:折合|本币|人民币合计|折合人民币|结算金额|本位币)/i,
      /(?:local\s*amount|settlement\s*amount|converted\s*amount|cny\s*total|rmb\s*total)/i,
    ],
  },
  {
    role: 'usdAmount',
    patterns: [
      /^(?:usd|us\$|美金|美元)(?:\s*(?:金额|应收|实收|小计|费用|amount|total))?$/i,
      /(?:usd\s*amount|amount\s*\(\s*usd\s*\)|美元金额|美金金额|应收\s*usd|usd\s*应收|外币金额\s*\(?\s*usd)/i,
    ],
  },
  {
    role: 'eurAmount',
    patterns: [
      /^(?:eur|欧元)(?:\s*(?:金额|应收|实收|小计|费用|amount|total))?$/i,
      /(?:eur\s*amount|amount\s*\(\s*eur\s*\)|欧元金额|应收\s*eur)/i,
    ],
  },
  {
    role: 'cnyAmount',
    patterns: [
      /^(?:cny|rmb|人民币)(?:\s*(?:金额|应收|实收|小计|费用|amount|total))?$/i,
      /(?:(?:rmb|cny)\s*amount|amount\s*\(\s*(?:rmb|cny)\s*\)|人民币金额|rmb金额|cny金额|应收\s*(?:rmb|cny))/i,
    ],
  },
  {
    role: 'billedFxRate',
    patterns: [
      /^(?:汇率|结算汇率|折算汇率|fx|fx\s*rate|ex\.?\s*rate|exchange\s*rate|rate\s*of\s*exchange)$/i,
      /(?:汇率|exchange\s*rate|fx\s*rate)/i,
    ],
  },
  {
    role: 'currency',
    patterns: [/^(?:币种|币别|货币|ccy|curr|currency)$/i, /(?:币种|currency)/i],
  },
  {
    role: 'unitPrice',
    patterns: [
      /^(?:单价|费率|价格|unit\s*price|rate|price|tariff)$/i,
      /(?:单价|unit\s*price|unit\s*rate)/i,
    ],
  },
  {
    role: 'quantity',
    patterns: [
      /^(?:数量|件数|箱量|柜数|计费数量|qty|quantity|count|vol|volume|cbm)$/i,
      /(?:数量|quantity|qty)/i,
    ],
  },
  {
    role: 'unit',
    patterns: [
      /^(?:单位|计费单位|计费方式|unit|uom|basis|billing\s*unit|per)$/i,
      /(?:计费单位|billing\s*unit)/i,
    ],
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
    patterns: [
      /^(?:柜号|箱号|集装箱号|cntr|container|container\s*no\.?)$/i,
      /(?:柜号|箱号|container\s*no)/i,
    ],
  },
]

const FOOTER_ROW_RE =
  /^(?:(?:usd|rmb|cny|eur|gbp|hkd|jpy|美元|美金|人民币|欧元|本币|外币|费用|税费|金额|应付|应收)\s*(?:合计|小计|总计|总额|(?:subtotal|sub\s*-?\s*total|total)\b)|合计|总计|小计|总金额|应付合计|应付总计|应收合计|应收总计|本期应付|金额合计|金额总计|小计金额|税费小计|费用合计|费用小计|折合(?:人民币|本币)?合计|开户行|银行账号|备注|说明|制单|审核|(?:grand\s*total|sub\s*-?\s*total|subtotal|balance\s*due|amount\s*due|bank\s*details|remarks?|note\s*:)|total(?:\s*[:(\-\/]|\s+(?:usd|rmb|cny|eur|gbp|hkd|jpy|amount|due|payable|charges?)\b|$))/i

const GENERIC_AMOUNT_SUBHEADER_RE = /^(?:金额|小计|实收|应收|amount|total|subtotal)$/i

function classifyHeaderCell(cell: string): ColumnRole {
  const cleaned = normalizeFullWidthText(cell).replace(/\s+/g, ' ').trim()
  if (!cleaned) return 'ignore'
  for (const { role, patterns } of HEADER_ROLE_RULES) {
    if (patterns.some((re) => re.test(cleaned))) {
      return role
    }
  }
  return 'ignore'
}

function detectCurrencyGroupTag(cell: string): 'USD' | 'CNY' | 'EUR' | null {
  const cleaned = normalizeFullWidthText(cell).replace(/\s+/g, ' ').trim()
  if (!cleaned || cleaned.length > 24 || /\d/.test(cleaned)) return null
  const hasUsd = /(?:USD|US\$|美金|美元)/i.test(cleaned)
  const hasCny = /(?:CNY|RMB|人民币)/i.test(cleaned)
  const hasEur = /(?:EUR|欧元)/i.test(cleaned)
  const hits = Number(hasUsd) + Number(hasCny) + Number(hasEur)
  if (hits !== 1) return null
  if (hasUsd) return 'USD'
  if (hasEur) return 'EUR'
  return 'CNY'
}

/**
 * Extracts forward-filled currency group headers from row r-1 when an ERP sheet exports
 * a 2-row stacked merged header (e.g. Row 0: "美金 (USD)" spanning cols 2-3, Row 1: "单价 | 金额").
 */
function buildStackedCurrencyGroups(
  prevRow: string[] | undefined,
  colCount: number,
): Array<'USD' | 'CNY' | 'EUR' | null> {
  const groups: Array<'USD' | 'CNY' | 'EUR' | null> = Array.from({ length: colCount }, () => null)
  if (!prevRow) return groups

  let detectedAny = false
  for (let c = 0; c < Math.min(prevRow.length, colCount); c++) {
    const tag = detectCurrencyGroupTag(prevRow[c] ?? '')
    if (tag) {
      groups[c] = tag
      detectedAny = true
    }
  }
  if (!detectedAny) return groups

  // Forward-fill across at most 2 immediately trailing empty cells (typical merged 2-3 col group)
  for (let c = 0; c < colCount; c++) {
    const tag = groups[c]
    if (!tag) continue
    for (let offset = 1; offset <= 2 && c + offset < colCount; offset++) {
      const neighborRaw = (prevRow[c + offset] ?? '').trim()
      if (neighborRaw !== '' || groups[c + offset] !== null) break
      groups[c + offset] = tag
    }
  }
  return groups
}

/**
 * Scans the top rows of a sheet to automatically locate the header row and map columns.
 * Supports both single-currency tables and Chinese dual-currency split-column Debit Notes/SOAs
 * (including 2-row stacked ERP merged headers).
 */
export function detectColumnMapping(sheet: ParsedSheet): ColumnMapping {
  const scanLimit = Math.min(sheet.rows.length, 15)
  let bestRowIndex = -1
  let bestScore = 0
  let bestMapping: Record<number, ColumnRole> = {}

  for (let r = 0; r < scanLimit; r++) {
    const row = sheet.rows[r] ?? []
    const prevRow = r > 0 ? sheet.rows[r - 1] : undefined
    const stackedGroups = buildStackedCurrencyGroups(prevRow, row.length)
    const mapping: Record<number, ColumnRole> = {}
    const usedRoles = new Set<ColumnRole>()
    let score = 0

    for (let c = 0; c < row.length; c++) {
      const cellText = (row[c] ?? '').replace(/\s+/g, ' ').trim()
      let role = classifyHeaderCell(cellText)

      // Fuse 2-row stacked currency group headers (e.g. "美金(USD)" above "金额" -> usdAmount)
      const groupTag = stackedGroups[c]
      if (groupTag && GENERIC_AMOUNT_SUBHEADER_RE.test(cellText)) {
        role = groupTag === 'USD' ? 'usdAmount' : groupTag === 'EUR' ? 'eurAmount' : 'cnyAmount'
      }

      if (role !== 'ignore' && !usedRoles.has(role)) {
        mapping[c] = role
        usedRoles.add(role)
        score +=
          role === 'rawName' ||
          role === 'billedAmount' ||
          role === 'usdAmount' ||
          role === 'cnyAmount' ||
          role === 'eurAmount' ||
          role === 'unitPrice'
            ? 2
            : 1
      }
    }

    // Disambiguate single-currency Debit Notes that have "币种 + 原币金额 + 人民币金额":
    // when no foreign split-currency column exists and currency/billedAmount is already present,
    // treat "人民币金额 / CNY Amount" as the converted settlement column (billedSettlementAmount).
    if (
      usedRoles.has('cnyAmount') &&
      !usedRoles.has('usdAmount') &&
      !usedRoles.has('eurAmount') &&
      !usedRoles.has('billedSettlementAmount') &&
      (usedRoles.has('currency') || usedRoles.has('billedAmount'))
    ) {
      for (const [colStr, assigned] of Object.entries(mapping)) {
        if (assigned === 'cnyAmount') {
          mapping[Number(colStr)] = 'billedSettlementAmount'
          usedRoles.delete('cnyAmount')
          usedRoles.add('billedSettlementAmount')
          break
        }
      }
    }

    // Require at least 2 distinct recognized header columns so a single currency value ("USD")
    // inside a headerless data row never falsely wins as a table header.
    if (usedRoles.size < 2) continue

    // Prefer the detail row over a parent currency-group row on equal score
    if (score > bestScore || (score === bestScore && score >= 2 && usedRoles.has('rawName'))) {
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
        const val = normalizeFullWidthText(sampleRow[c] ?? '').trim()
        if (/^(?:USD|CNY|RMB|EUR|GBP|HKD|JPY)$/i.test(val)) {
          fallback[c] = 'currency'
        } else if (
          /^(?:(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|[\$€£¥￥])\s*)?(?:\([\d,]+(?:\.\d+)?\)|-?[\d,]+(?:\.\d+)?)(?:\s*(?:USD|EUR|GBP|HKD|JPY|CNY|RMB|元|刀))?$/i.test(
            val,
          )
        ) {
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

function parseCurrencyCellOrNull(text: string): CurrencyCode | null {
  const upper = normalizeFullWidthText(text).toUpperCase()
  if (/(?:US\$|USD|\$|美金|美元)/.test(upper)) return 'USD'
  if (/(?:EUR|€|欧元)/.test(upper)) return 'EUR'
  if (/(?:GBP|£|英镑)/.test(upper)) return 'GBP'
  if (/(?:HK\$|HKD|港币)/.test(upper)) return 'HKD'
  if (/(?:JPY|日元)/.test(upper)) return 'JPY'
  if (/(?:CNY|RMB|¥|￥|人民币|元)/.test(upper)) return 'CNY'
  return null
}

function parseCurrencyCell(text: string, fallback: CurrencyCode): CurrencyCode {
  return parseCurrencyCellOrNull(text) ?? fallback
}

function parseNumericCell(text: string): number | null {
  const trimmed = normalizeFullWidthText(text).trim()
  // Support accounting parentheses negatives like "(250.00)", "($120.50)", or full-width "（250.00）"
  const isParenNeg = /^\(.*\)$/.test(trimmed)
  const cleaned = trimmed
    .replace(/^\(|\)$/g, '')
    .replace(/(?:US\$|USD|EUR|GBP|HKD|JPY|CNY|RMB|\$|€|£|¥|￥|元|刀)/gi, '')
    .replaceAll(',', '')
    .replace(/\s+/g, '')
    .trim()
  if (!cleaned) return null
  const match = /-?\d+(?:\.\d+)?/.exec(cleaned)
  if (!match) return null
  const num = Number(match[0])
  if (!Number.isFinite(num)) return null
  return isParenNeg && num > 0 ? -num : num
}

function parseUnitCell(text: string): BillingUnit | null {
  const upper = normalizeFullWidthText(text).toUpperCase().trim()
  if (!upper) return null
  if (/(?:B\/?L|BILL|SET|DOC|票|提单|份)/.test(upper)) return 'per_bl'
  if (/(?:CNTR|CTR|CONT|TEU|FEU|20['"]?(?:GP|DC|FT)|40['"]?(?:GP|DC|FT|HQ|HC|RF|RH)|45['"]?(?:HQ|HC)|BOX|柜|箱)/.test(upper)) {
    return 'per_container'
  }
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

    const firstText = normalizeFullWidthText(nonEmptyCells[0] ?? '').trim()
    const rawName = getCell(row, 'rawName')
    const normalizedRawName = normalizeFullWidthText(rawName).trim()

    if (FOOTER_ROW_RE.test(normalizedRawName || firstText) || FOOTER_ROW_RE.test(firstText)) {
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

    const unitPriceRaw = getCell(row, 'unitPrice')
    const parsedUnitPrice = parseNumericCell(unitPriceRaw)
    const parsedQty = parseNumericCell(getCell(row, 'quantity'))
    const parsedFx = parseNumericCell(getCell(row, 'billedFxRate'))
    const settlementRaw = getCell(row, 'billedSettlementAmount')
    const parsedSettlement = parseNumericCell(settlementRaw)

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

    const containerNo = getCell(row, 'containerNo') || undefined
    const explicitBl = hasBlCol ? getCell(row, 'blNo') : ''
    if (explicitBl) lastSeenBlNo = explicitBl
    const blNo = explicitBl || (hasBlCol ? lastSeenBlNo : undefined)

    // Check split-currency columns (USD / CNY / EUR side-by-side) first
    const splitCandidates: Array<{ ccy: CurrencyCode; amount: number }> = []
    const usdVal = parseNumericCell(getCell(row, 'usdAmount'))
    const cnyVal = parseNumericCell(getCell(row, 'cnyAmount'))
    const eurVal = parseNumericCell(getCell(row, 'eurAmount'))
    if (usdVal !== null && usdVal !== 0) splitCandidates.push({ ccy: 'USD', amount: usdVal })
    if (cnyVal !== null && cnyVal !== 0) splitCandidates.push({ ccy: 'CNY', amount: cnyVal })
    if (eurVal !== null && eurVal !== 0) splitCandidates.push({ ccy: 'EUR', amount: eurVal })

    if (splitCandidates.length > 0) {
      for (const entry of splitCandidates) {
        const isMultiOnRow = splitCandidates.length > 1
        const unitPrice =
          !isMultiOnRow && parsedUnitPrice !== null
            ? parsedUnitPrice
            : Number((entry.amount / quantity).toFixed(4))
        const billedFxRate =
          parsedFx !== null && parsedFx > 0 && entry.ccy !== defaultCurrency
            ? parsedFx
            : undefined
        const id = isMultiOnRow
          ? `imp-${sheet.sourceType}-${r + 1}-${entry.ccy.toLowerCase()}`
          : `imp-${sheet.sourceType}-${r + 1}`

        rows.push({
          sourceRowIndex: r,
          canonicalId: normalized.canonicalId,
          item: {
            id,
            rawName: isMultiOnRow ? `${rawName} (${entry.ccy})` : rawName,
            currency: entry.ccy,
            unitPrice,
            quantity,
            unit,
            billedAmount: entry.amount,
            billedFxRate,
            billedSettlementAmount:
              !isMultiOnRow && parsedSettlement !== null ? parsedSettlement : undefined,
            containerNo,
            blNo,
          },
          quoteItem: {
            id: `q-${id}`,
            rawName: isMultiOnRow ? `${rawName} (${entry.ccy})` : rawName,
            currency: entry.ccy,
            unitPrice,
            quantity,
            unit,
          },
        })
      }
      continue
    }

    // Standard single-amount column mode
    const currencyRaw = getCell(row, 'currency')
    const billedAmountRaw = getCell(row, 'billedAmount')
    const parsedBilledAmount = parseNumericCell(billedAmountRaw)

    if (parsedUnitPrice === null && parsedBilledAmount === null && parsedSettlement === null) {
      skippedRows.push({ rowIndex: r, reason: 'no_amount' })
      continue
    }

    const explicitCurrency = currencyRaw ? parseCurrencyCellOrNull(currencyRaw) : null
    const currency =
      explicitCurrency ?? parseCurrencyCell(`${unitPriceRaw} ${billedAmountRaw}`, defaultCurrency)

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
