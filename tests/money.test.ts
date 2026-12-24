import { describe, expect, it } from 'vitest'
import {
  computeFxMarkupBps,
  convertMinorCurrency,
  formatMoney,
  fromMinor,
  multiplyMinorByQuantity,
  parseDecimalToScaledBigInt,
  toMinor,
} from '@/domain/primitives/money'

describe('money fixed-point primitives', () => {
  it('avoids IEEE-754 0.1 + 0.2 drift', () => {
    const sum = toMinor(0.1, 'USD') + toMinor(0.2, 'USD')
    expect(sum).toBe(30)
    expect(fromMinor(sum, 'USD')).toBe(0.3)
  })

  it('applies exact HALF_UP rounding on 1.005 and negative ties', () => {
    expect(toMinor('1.005', 'USD')).toBe(101)
    expect(toMinor(1.005, 'USD')).toBe(101)
    expect(toMinor('-1.005', 'USD')).toBe(-101)
    expect(toMinor('2.344', 'CNY')).toBe(234)
    expect(toMinor('2.345', 'CNY')).toBe(235)
  })

  it('parses comma-formatted and scientific notation strings', () => {
    expect(toMinor('12,345.67', 'CNY')).toBe(1234567)
    expect(parseDecimalToScaledBigInt('2.5e3', 2)).toBe(250000n)
    expect(parseDecimalToScaledBigInt('1e-4', 4)).toBe(1n)
  })

  it('supports zero-decimal JPY currency', () => {
    expect(toMinor(15000, 'JPY')).toBe(15000)
    expect(fromMinor(15000, 'JPY')).toBe(15000)
    expect(formatMoney(15000, 'JPY')).toBe('JPY 15,000')
  })

  it('multiplies fractional LCL CBM quantities with HALF_UP rounding', () => {
    // 260.50 CNY/CBM * 12.375 CBM = 3223.6875 -> 3223.69 CNY
    const unit = toMinor(260.5, 'CNY')
    expect(multiplyMinorByQuantity(unit, 12.375)).toBe(322369)

    // 19.99 USD * 3.5 = 69.965 -> 69.97 USD
    expect(multiplyMinorByQuantity(toMinor(19.99, 'USD'), 3.5)).toBe(6997)
  })

  it('converts currencies with 6-decimal FX precision', () => {
    // USD 2,450.00 * 7.2345 = CNY 17,724.525 -> 17,724.53
    expect(convertMinorCurrency(toMinor(2450, 'USD'), 'USD', 'CNY', 7.2345)).toBe(1772453)
    // Same currency returns unchanged
    expect(convertMinorCurrency(115000, 'CNY', 'CNY', 99)).toBe(115000)
    // JPY 10,000 * 0.0067 = USD 67.00
    expect(convertMinorCurrency(10000, 'JPY', 'USD', 0.0067)).toBe(6700)
  })

  it('computes FX markup in basis points accurately', () => {
    // (7.45 - 7.15) / 7.15 = 4.1958% -> 420 bps
    expect(computeFxMarkupBps(7.45, 7.15)).toBe(420)
    // Discounted rate: (7.10 - 7.15) / 7.15 = -0.6993% -> -70 bps
    expect(computeFxMarkupBps(7.1, 7.15)).toBe(-70)
    expect(computeFxMarkupBps(7.15, 7.15)).toBe(0)
  })

  it('formats money strings with codes or symbols', () => {
    expect(formatMoney(245050, 'USD')).toBe('USD 2,450.50')
    expect(formatMoney(245050, 'USD', true)).toBe('$2,450.50')
    expect(formatMoney(-12500, 'CNY', true)).toBe('-¥125.00')
    expect(formatMoney(0, 'EUR')).toBe('EUR 0.00')
  })

  it('rejects invalid numeric or FX inputs', () => {
    expect(() => toMinor(Number.NaN, 'USD')).toThrow()
    expect(() => toMinor(Number.POSITIVE_INFINITY, 'USD')).toThrow()
    expect(() => toMinor('abc', 'USD')).toThrow()
    expect(() => toMinor('', 'USD')).toThrow()
    expect(() => computeFxMarkupBps(7.2, 0)).toThrow()
  })
})
