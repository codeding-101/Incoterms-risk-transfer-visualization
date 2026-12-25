export interface IsoContainerValidation {
  raw: string
  normalized: string
  formatValid: boolean
  checkDigitValid: boolean
  ownerCode?: string
  category?: string
  serial?: string
  actualCheckDigit?: number
  expectedCheckDigit?: number
  carrierHint?: string
}

/**
 * ISO 6346 letter-to-number table: A=10, skipping multiples of 11 (11, 22, 33).
 */
const LETTER_VALUES: Record<string, number> = {
  A: 10, B: 12, C: 13, D: 14, E: 15, F: 16, G: 17, H: 18, I: 19, J: 20,
  K: 21, L: 23, M: 24, N: 25, O: 26, P: 27, Q: 28, R: 29, S: 30, T: 31,
  U: 32, V: 34, W: 35, X: 36, Y: 37, Z: 38,
}

/** Major global container liner BIC owner prefixes (first 4 chars). */
const CARRIER_BIC_HINTS: Record<string, string> = {
  MAEU: 'Maersk',
  MSKU: 'Maersk',
  MRKU: 'Maersk',
  SUDU: 'Hamburg Süd / Maersk',
  MSCU: 'MSC',
  MEDU: 'MSC',
  COSU: 'COSCO',
  CBHU: 'COSCO',
  CSNU: 'COSCO',
  CMAU: 'CMA CGM',
  CGMU: 'CMA CGM',
  ECMU: 'CMA CGM',
  HLCU: 'Hapag-Lloyd',
  HLXU: 'Hapag-Lloyd',
  OOLU: 'OOCL',
  EMCU: 'Evergreen',
  EITU: 'Evergreen',
  EGHU: 'Evergreen',
  ONEU: 'ONE',
  NYKU: 'ONE / NYK',
  YMLU: 'Yang Ming',
  ZIMU: 'ZIM',
  WHLU: 'Wan Hai',
  HDMU: 'HMM',
  MATU: 'Matson',
  SEGU: 'Seaco (Leased)',
  TGHU: 'Textainer (Leased)',
  TRHU: 'Triton (Leased)',
}

/**
 * Computes the exact ISO 6346 check digit (0–9) for a 10-character prefix (4 letters + 6 digits).
 */
export function computeIso6346CheckDigit(prefix10: string): number {
  const clean = prefix10.toUpperCase()
  if (!/^[A-Z]{4}\d{6}$/.test(clean)) {
    throw new Error(`Invalid ISO 6346 10-char prefix: "${prefix10}"`)
  }
  let sum = 0
  for (let i = 0; i < 10; i++) {
    const ch = clean[i]!
    const val = i < 4 ? LETTER_VALUES[ch]! : Number(ch)
    sum += val * (1 << i) // weight = 2^i
  }
  const rem = sum % 11
  return rem === 10 ? 0 : rem
}

/**
 * Validates a shipping container number against the international ISO 6346 standard
 * (4-letter BIC owner+category code + 6 serial digits + 1 modulo-11 check digit).
 */
export function validateIsoContainerNo(raw: string): IsoContainerValidation {
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const match = normalized.match(/^([A-Z]{3})([UJZ])(\d{6})(\d)$/)
  if (!match) {
    return {
      raw,
      normalized,
      formatValid: false,
      checkDigitValid: false,
      carrierHint: CARRIER_BIC_HINTS[normalized.slice(0, 4)],
    }
  }

  const ownerPrefix4 = `${match[1]!}${match[2]!}`
  const serial = match[3]!
  const actualCheckDigit = Number(match[4]!)
  const expectedCheckDigit = computeIso6346CheckDigit(`${ownerPrefix4}${serial}`)

  return {
    raw,
    normalized,
    formatValid: true,
    checkDigitValid: actualCheckDigit === expectedCheckDigit,
    ownerCode: match[1]!,
    category: match[2]!,
    serial,
    actualCheckDigit,
    expectedCheckDigit,
    carrierHint: CARRIER_BIC_HINTS[ownerPrefix4],
  }
}
