import type { CurrencyCode } from '@/rules/types'

export const CURRENCY_DECIMALS: Record<CurrencyCode, number> = {
  CNY: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  HKD: 2,
  JPY: 0,
}

export const CURRENCY_SYMBOL: Record<CurrencyCode, string> = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  GBP: '£',
  HKD: 'HK$',
  JPY: '¥',
}

const pow10BigInt = (exp: number): bigint => 10n ** BigInt(exp)

/**
 * Exact HALF_UP integer division: rounds ties (0.5) away from zero.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive')
  }
  const negative = numerator < 0n
  const absNum = negative ? -numerator : numerator
  const quotient = absNum / denominator
  const remainder = absNum % denominator
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient
  return negative ? -rounded : rounded
}

/**
 * Parses a decimal string or number into a scaled BigInt with exact HALF_UP rounding.
 * Avoids IEEE-754 binary float errors (e.g. 1.005 * 100 === 100.49999999999999).
 */
export function parseDecimalToScaledBigInt(value: number | string, scale: number): bigint {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`Invalid numeric value: ${value}`)
  }

  let raw = typeof value === 'number' ? value.toString() : value.trim().replaceAll(',', '')
  if (raw === '' || raw === '-' || raw === '+') {
    throw new Error(`Invalid decimal string: "${value}"`)
  }

  // Handle scientific notation (e.g. 1e-7 or 2.5e3)
  if (raw.includes('e') || raw.includes('E')) {
    const num = Number(raw)
    if (!Number.isFinite(num)) {
      throw new Error(`Invalid decimal string: "${value}"`)
    }
    raw = num.toFixed(Math.max(scale + 6, 12))
  }

  let negative = false
  if (raw.startsWith('-')) {
    negative = true
    raw = raw.slice(1)
  } else if (raw.startsWith('+')) {
    raw = raw.slice(1)
  }

  const parts = raw.split('.')
  if (parts.length > 2) {
    throw new Error(`Invalid decimal format: "${value}"`)
  }

  const intPart = (parts[0] ?? '0') === '' ? '0' : (parts[0] ?? '0')
  const fracPart = parts[1] ?? ''

  if (!/^\d+$/.test(intPart) || (fracPart !== '' && !/^\d+$/.test(fracPart))) {
    throw new Error(`Invalid decimal characters: "${value}"`)
  }

  const combinedDigits = intPart + fracPart
  const currentScale = fracPart.length
  const baseValue = BigInt(combinedDigits)

  let scaled: bigint
  if (currentScale === scale) {
    scaled = baseValue
  } else if (currentScale < scale) {
    scaled = baseValue * pow10BigInt(scale - currentScale)
  } else {
    scaled = divRoundHalfUp(baseValue, pow10BigInt(currentScale - scale))
  }

  return negative ? -scaled : scaled
}

/**
 * Converts major currency amount (e.g. 19.99 USD) to integer minor units (1999).
 */
export function toMinor(amount: number | string, currency: CurrencyCode): number {
  const decimals = CURRENCY_DECIMALS[currency]
  return Number(parseDecimalToScaledBigInt(amount, decimals))
}

/**
 * Converts integer minor units back to standard major numeric value for display/export.
 */
export function fromMinor(minor: number, currency: CurrencyCode): number {
  const decimals = CURRENCY_DECIMALS[currency]
  return minor / 10 ** decimals
}

/**
 * Multiplies a minor-unit price by an arbitrary decimal quantity (up to 6 decimal places) with exact HALF_UP rounding.
 */
export function multiplyMinorByQuantity(unitPriceMinor: number, quantity: number | string): number {
  const QTY_SCALE = 6
  const scaledQty = parseDecimalToScaledBigInt(quantity, QTY_SCALE)
  const product = BigInt(Math.trunc(unitPriceMinor)) * scaledQty
  return Number(divRoundHalfUp(product, pow10BigInt(QTY_SCALE)))
}

/**
 * Converts minor units from one currency to another using exact fixed-point FX rate (up to 6 decimals).
 * fxRate represents how many units of `toCurrency` equal 1 unit of `fromCurrency`.
 */
export function convertMinorCurrency(
  amountMinor: number,
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
  fxRate: number | string,
): number {
  if (fromCurrency === toCurrency) {
    return Math.trunc(amountMinor)
  }

  const FX_SCALE = 6
  const fromDec = CURRENCY_DECIMALS[fromCurrency]
  const toDec = CURRENCY_DECIMALS[toCurrency]
  const scaledFx = parseDecimalToScaledBigInt(fxRate, FX_SCALE)

  const numerator = BigInt(Math.trunc(amountMinor)) * scaledFx * pow10BigInt(toDec)
  const denominator = pow10BigInt(fromDec + FX_SCALE)
  return Number(divRoundHalfUp(numerator, denominator))
}

/**
 * Computes FX markup in basis points (100 bps = 1.00%).
 * Positive means billedRate is higher than benchmarkRate.
 */
export function computeFxMarkupBps(
  billedRate: number | string,
  benchmarkRate: number | string,
): number {
  const SCALE = 6
  const billed = parseDecimalToScaledBigInt(billedRate, SCALE)
  const benchmark = parseDecimalToScaledBigInt(benchmarkRate, SCALE)
  if (benchmark <= 0n) {
    throw new Error('Benchmark FX rate must be positive')
  }
  const diff = billed - benchmark
  return Number(divRoundHalfUp(diff * 10000n, benchmark))
}

/**
 * Formats integer minor units into human-readable currency string (e.g. "USD 2,450.00").
 */
export function formatMoney(minor: number, currency: CurrencyCode, useSymbol = false): string {
  const decimals = CURRENCY_DECIMALS[currency]
  const negative = minor < 0
  const absMinor = Math.abs(Math.trunc(minor))
  const divisor = 10 ** decimals
  const intPart = Math.floor(absMinor / divisor)
  const fracPart = decimals > 0 ? String(absMinor % divisor).padStart(decimals, '0') : ''

  const intFormatted = intPart.toLocaleString('en-US')
  const numberText = decimals > 0 ? `${intFormatted}.${fracPart}` : intFormatted
  const prefix = useSymbol ? CURRENCY_SYMBOL[currency] : `${currency} `
  return `${negative ? '-' : ''}${prefix}${numberText}`
}
