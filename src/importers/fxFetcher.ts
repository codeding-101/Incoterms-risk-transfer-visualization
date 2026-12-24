import type { CurrencyCode } from '@/rules/types'

export interface FetchedFxResult {
  settlementCurrency: CurrencyCode
  /** Benchmark FX rates: 1 unit of foreign currency = rate units of settlementCurrency. */
  rates: Partial<Record<CurrencyCode, number>>
  sourceDate: string
  provider: string
}

const SUPPORTED_CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']

/**
 * Pure converter: given rates quoted as "1 base = X target" (e.g. Frankfurter/ECB response),
 * computes benchmark FX rates expressed as "1 foreign = Y settlementCurrency".
 */
export function computeBenchmarkRatesFromBase(
  baseCurrency: CurrencyCode,
  rawRatesFromBase: Partial<Record<CurrencyCode, number>>,
  settlementCurrency: CurrencyCode,
): Partial<Record<CurrencyCode, number>> {
  // Normalize everything into "units per 1 baseCurrency"
  const perBase: Partial<Record<CurrencyCode, number>> = {
    ...rawRatesFromBase,
    [baseCurrency]: 1,
  }

  const settlePerBase = perBase[settlementCurrency]
  if (!settlePerBase || !Number.isFinite(settlePerBase) || settlePerBase <= 0) {
    throw new Error(`Missing rate for settlement currency ${settlementCurrency}`)
  }

  const result: Partial<Record<CurrencyCode, number>> = {}
  for (const ccy of SUPPORTED_CURRENCIES) {
    if (ccy === settlementCurrency) continue
    const foreignPerBase = perBase[ccy]
    if (!foreignPerBase || !Number.isFinite(foreignPerBase) || foreignPerBase <= 0) continue
    // 1 foreign = (settlePerBase / foreignPerBase) settlementCurrency
    result[ccy] = Number((settlePerBase / foreignPerBase).toFixed(4))
  }

  return result
}

/**
 * Fetches free, zero-key ECB reference exchange rates directly from api.frankfurter.dev
 * ONLY when explicitly triggered by the user. Sends zero business data.
 */
export async function fetchPublicBenchmarkFxRates(
  settlementCurrency: CurrencyCode,
  fetchFn: typeof fetch = fetch,
): Promise<FetchedFxResult> {
  const symbols = SUPPORTED_CURRENCIES.filter((c) => c !== 'EUR').join(',')
  const url = `https://api.frankfurter.dev/v1/latest?base=EUR&symbols=${symbols}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)

  try {
    const res = await fetchFn(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`FX API returned HTTP ${res.status}`)
    }
    const data = (await res.json()) as {
      base?: string
      date?: string
      rates?: Partial<Record<CurrencyCode, number>>
    }
    if (!data.rates || typeof data.rates !== 'object') {
      throw new Error('Malformed FX response')
    }

    const rates = computeBenchmarkRatesFromBase('EUR', data.rates, settlementCurrency)
    return {
      settlementCurrency,
      rates,
      sourceDate: data.date ?? new Date().toISOString().slice(0, 10),
      provider: 'ECB / Frankfurter',
    }
  } finally {
    clearTimeout(timer)
  }
}
