import { DEFAULT_RULES_PACK, type BillingUnit, type CurrencyCode, type RulesPack } from '@/rules'
import { ChargeNormalizer } from '@/domain/normalizer/chargeNormalizer'
import { fromMinor, multiplyMinorByQuantity, toMinor } from '@/domain/primitives/money'
import type { ShipmentContext } from '@/domain/audit/types'
import type { ParsedChargeDraft } from './textParser'
import type { AiExtractorSettings } from '@/storage/aiSettings'

const VALID_CURRENCIES = new Set<CurrencyCode>(['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY'])
const VALID_UNITS = new Set<BillingUnit>([
  'per_bl',
  'per_container',
  'per_cbm',
  'per_kg',
  'per_day',
  'per_shipment',
  'percentage',
  'flexible',
])

const SYSTEM_PROMPT = `You are a strict international freight Debit Note / Quote data extractor.
Extract ONLY the fee line items from the provided text or scanned invoice image.
NEVER judge whether a fee is right or wrong. NEVER invent fees.
Return ONLY a valid JSON array with no markdown or commentary. Each object must have:
{
  "rawName": string,
  "currency": "CNY" | "USD" | "EUR" | "GBP" | "HKD" | "JPY",
  "unitPrice": number,
  "quantity": number,
  "unit": "per_bl" | "per_container" | "per_cbm" | "per_kg" | "per_day" | "per_shipment",
  "billedAmount": number,
  "billedFxRate": number | null
}`

/**
 * Deterministically extracts, validates, and normalizes the JSON array returned by an LLM/VLM.
 * Every parsed line still goes into the editable preview & 100% deterministic FreightLint audit engine.
 */
export function parseAiExtractedJson(
  rawContent: string,
  options?: {
    shipment?: Partial<ShipmentContext>
    rulesPack?: RulesPack
  },
): ParsedChargeDraft[] {
  const rulesPack = options?.rulesPack ?? DEFAULT_RULES_PACK
  const normalizer = new ChargeNormalizer(rulesPack.taxonomy)
  const defaultCurrency: CurrencyCode = options?.shipment?.settlementCurrency ?? 'CNY'

  // Strip optional markdown code fences or prose wrapping the JSON array
  let cleaned = rawContent.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned)
  if (fenced?.[1]) {
    cleaned = fenced[1].trim()
  }

  const startIdx = cleaned.indexOf('[')
  const endIdx = cleaned.lastIndexOf(']')
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error('Model response did not contain a valid JSON array')
  }

  const parsed = JSON.parse(cleaned.slice(startIdx, endIdx + 1)) as unknown
  if (!Array.isArray(parsed)) {
    throw new Error('Extracted payload is not an array')
  }

  const drafts: ParsedChargeDraft[] = []

  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i]
    if (!row || typeof row !== 'object') continue
    const obj = row as Record<string, unknown>

    const rawName = String(obj.rawName ?? obj.name ?? obj.description ?? '').trim()
    if (!rawName) continue

    const rawCcy = String(obj.currency ?? defaultCurrency).toUpperCase().trim() as CurrencyCode
    const currency: CurrencyCode = VALID_CURRENCIES.has(rawCcy) ? rawCcy : defaultCurrency

    const rawUnit = String(obj.unit ?? '').toLowerCase().trim() as BillingUnit
    const normalized = normalizer.normalize(rawName)
    const mode = options?.shipment?.transportMode ?? 'FCL'
    const unit: BillingUnit = VALID_UNITS.has(rawUnit)
      ? rawUnit
      : (mode === 'LCL'
          ? normalized.entry?.expectedUnitLcl
          : normalized.entry?.expectedUnitFcl) ?? 'per_bl'

    const qtyNum = Number(obj.quantity ?? 1)
    const quantity = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1

    const upNum = Number(obj.unitPrice)
    const amtNum = Number(obj.billedAmount ?? obj.amount)
    if (!Number.isFinite(upNum) && !Number.isFinite(amtNum)) continue

    const unitPrice =
      Number.isFinite(upNum) && upNum >= 0
        ? upNum
        : Number(((Number.isFinite(amtNum) ? amtNum : 0) / quantity).toFixed(4))

    const computedOrig = fromMinor(
      multiplyMinorByQuantity(toMinor(unitPrice, currency), quantity),
      currency,
    )
    const billedAmount = Number.isFinite(amtNum) && amtNum >= 0 ? amtNum : computedOrig

    const fxNum = Number(obj.billedFxRate)
    const billedFxRate =
      obj.billedFxRate !== null &&
      obj.billedFxRate !== undefined &&
      Number.isFinite(fxNum) &&
      fxNum > 0 &&
      currency !== defaultCurrency
        ? fxNum
        : undefined

    drafts.push({
      id: `ai-${i + 1}`,
      rawName,
      canonicalId: normalized.canonicalId,
      currency,
      unitPrice,
      quantity,
      unit,
      billedAmount,
      billedFxRate,
      sourceLine: rawName,
    })
  }

  return drafts
}

export function buildOpenAiExtractPayload(params: {
  model: string
  rawText?: string
  imageDataUrl?: string
}) {
  const userContent: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = []

  if (params.rawText?.trim()) {
    userContent.push({
      type: 'text',
      text: `Extract freight fee line items from this text:\n\n${params.rawText.trim()}`,
    })
  } else {
    userContent.push({
      type: 'text',
      text: 'Extract all freight fee line items from this scanned Debit Note image as JSON array.',
    })
  }

  if (params.imageDataUrl) {
    userContent.push({
      type: 'image_url',
      image_url: { url: params.imageDataUrl },
    })
  }

  return {
    model: params.model,
    temperature: 0,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: userContent.length === 1 && userContent[0]?.type === 'text'
          ? userContent[0].text
          : userContent,
      },
    ],
  }
}

/**
 * Calls user's own local Ollama or BYOK OpenAI-compatible endpoint directly from the browser.
 * Zero intermediary server. Output is sanitized strictly into ParsedChargeDraft[].
 */
export async function extractChargesWithAi(params: {
  settings: AiExtractorSettings
  rawText?: string
  imageDataUrl?: string
  shipment?: Partial<ShipmentContext>
  rulesPack?: RulesPack
  fetchFn?: typeof fetch
}): Promise<ParsedChargeDraft[]> {
  const { settings, rawText, imageDataUrl, shipment, rulesPack } = params
  const fetchFn = params.fetchFn ?? fetch

  const endpointStr = settings.endpointUrl.trim()
  if (!endpointStr || !settings.model.trim()) {
    throw new Error('Endpoint URL and Model name are required')
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(endpointStr)
  } catch {
    throw new Error('Invalid Endpoint URL format')
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Endpoint URL must use http:// or https://')
  }
  if (!rawText?.trim() && !imageDataUrl) {
    throw new Error('Provide either messy text or a scanned image')
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (settings.apiKey.trim()) {
    headers['Authorization'] = `Bearer ${settings.apiKey.trim()}`
  }

  const payload = buildOpenAiExtractPayload({
    model: settings.model.trim(),
    rawText,
    imageDataUrl,
  })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60_000)

  let res: Response
  try {
    res = await fetchFn(endpointStr, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Endpoint returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`)
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const content = data.choices?.[0]?.message?.content
  if (!content) {
    throw new Error('Empty response from model endpoint')
  }

  return parseAiExtractedJson(content, { shipment, rulesPack })
}
