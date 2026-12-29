import type { RulesPack } from '@/rules/types'
import {
  validateRulePackJson,
  type RulePackKind,
  type RuleValidationIssue,
} from '@/rules/rulePackValidator'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import {
  countCustomizedThresholds,
  resolveRuleThresholds,
  RULE_CATALOG,
  type AuditRuleConfig,
} from '@/domain/audit/ruleConfig'
import type { CustomPolicyRule } from '@/domain/audit/types'
import { isValidContractRateCard } from './contractRateCards'
import { isValidCustomPolicyRule } from './customPolicies'

export const SHARE_HASH_PREFIX = '#fl-rules='

const VALID_RULE_IDS = new Set(RULE_CATALOG.map((r) => r.ruleId))

function sanitizeSharedRuleConfig(raw: unknown): AuditRuleConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Partial<AuditRuleConfig>
  const disabledRuleIds = Array.isArray(obj.disabledRuleIds)
    ? Array.from(
        new Set(
          obj.disabledRuleIds.filter(
            (id): id is string => typeof id === 'string' && VALID_RULE_IDS.has(id),
          ),
        ),
      )
    : []
  const rawThresholds =
    obj.thresholds && typeof obj.thresholds === 'object' ? obj.thresholds : {}
  const resolved = resolveRuleThresholds({ disabledRuleIds, thresholds: rawThresholds })
  const thresholds: AuditRuleConfig['thresholds'] = {}
  for (const [k, v] of Object.entries(rawThresholds)) {
    if (k in resolved && typeof v === 'number' && Number.isFinite(v)) {
      const key = k as keyof typeof resolved
      thresholds[key] = resolved[key]
    }
  }
  if (disabledRuleIds.length === 0 && countCustomizedThresholds({ disabledRuleIds, thresholds }) === 0) {
    return undefined
  }
  return { disabledRuleIds, thresholds }
}

export interface SharedRulePackBundle {
  v: 1
  teamNote?: string
  sharedAt: string
  overrides: Partial<RulesPack>
  contractRateCards?: ContractRateCard[]
  customPolicies?: CustomPolicyRule[]
  auditRuleConfig?: AuditRuleConfig
}

export interface DecodedRuleShareResult {
  valid: boolean
  bundle?: SharedRulePackBundle
  validOverrides: Partial<RulesPack>
  validRateCards: ContractRateCard[]
  validCustomPolicies: CustomPolicyRule[]
  validRuleConfig?: AuditRuleConfig
  includedKinds: RulePackKind[]
  issues: RuleValidationIssue[]
}

const VALID_KINDS: RulePackKind[] = ['taxonomy', 'incoterms', 'portBenchmarks', 'ddTariffs']

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function gzipCompress(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gzipDecompress(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Encodes custom rule pack overrides and/or Contract Rate Cards into a zero-server URL `#hash` string
 * using browser-native gzip. Because URL fragments (`#...`) are never transmitted over HTTP,
 * team tariffs and contract rates remain 100% local-first.
 */
export async function encodeRuleShareHash(
  overrides: Partial<RulesPack>,
  teamNote?: string,
  contractRateCards?: ContractRateCard[],
  customPolicies?: CustomPolicyRule[],
  auditRuleConfig?: AuditRuleConfig,
): Promise<string> {
  const sanitizedCfg = sanitizeSharedRuleConfig(auditRuleConfig)
  const payload: SharedRulePackBundle = {
    v: 1,
    teamNote: teamNote?.trim() || undefined,
    sharedAt: new Date().toISOString().slice(0, 10),
    overrides,
    contractRateCards:
      contractRateCards && contractRateCards.length > 0 ? contractRateCards : undefined,
    customPolicies:
      customPolicies && customPolicies.length > 0 ? customPolicies : undefined,
    auditRuleConfig: sanitizedCfg,
  }
  const utf8 = new TextEncoder().encode(JSON.stringify(payload))

  if (typeof CompressionStream !== 'undefined') {
    const compressed = await gzipCompress(utf8)
    return `${SHARE_HASH_PREFIX}gz.${bytesToBase64Url(compressed)}`
  }
  return `${SHARE_HASH_PREFIX}raw.${bytesToBase64Url(utf8)}`
}

/**
 * Decodes and strictly validates a `#fl-rules=...` share hash against FreightLint's rule pack
 * and Contract Rate Card schemas.
 */
export async function decodeRuleShareHash(
  hash: string,
  basePack: RulesPack,
): Promise<DecodedRuleShareResult | null> {
  if (!hash || !hash.startsWith(SHARE_HASH_PREFIX)) return null

  const token = hash.slice(SHARE_HASH_PREFIX.length).trim()
  if (!token) return null

  try {
    let jsonBytes: Uint8Array
    if (token.startsWith('gz.')) {
      if (typeof DecompressionStream === 'undefined') {
        return {
          valid: false,
          validOverrides: {},
          validRateCards: [],
          validCustomPolicies: [],
          includedKinds: [],
          issues: [
            {
              path: '$',
              messageZh: '当前浏览器不支持原生 gzip 解压，无法解析团队分享链接。',
              messageEn: 'Browser does not support native gzip decompression.',
            },
          ],
        }
      }
      jsonBytes = await gzipDecompress(base64UrlToBytes(token.slice(3)))
    } else if (token.startsWith('raw.')) {
      jsonBytes = base64UrlToBytes(token.slice(4))
    } else {
      throw new Error('Unknown share encoding prefix')
    }

    const parsed = JSON.parse(new TextDecoder().decode(jsonBytes)) as Partial<SharedRulePackBundle>
    if (!parsed || parsed.v !== 1 || !parsed.overrides || typeof parsed.overrides !== 'object') {
      return {
        valid: false,
        validOverrides: {},
        validRateCards: [],
        validCustomPolicies: [],
        includedKinds: [],
        issues: [
          {
            path: '$',
            messageZh: '分享链接数据结构无效或版本不兼容。',
            messageEn: 'Invalid or unsupported shared rule link structure.',
          },
        ],
      }
    }

    const issues: RuleValidationIssue[] = []
    const validOverrides: Partial<RulesPack> = {}
    const includedKinds: RulePackKind[] = []

    // Validate taxonomy first so portBenchmarks referential integrity checks see custom charge IDs
    let runningPack: RulesPack = { ...basePack }
    for (const kind of VALID_KINDS) {
      const candidate = parsed.overrides[kind]
      if (candidate === undefined) continue
      const res = validateRulePackJson(kind, candidate, runningPack)
      if (!res.valid || !res.data) {
        issues.push(...res.issues)
      } else {
        ;(validOverrides as Record<string, unknown>)[kind] = res.data
        runningPack = { ...runningPack, [kind]: res.data }
        includedKinds.push(kind)
      }
    }

    const validRateCards: ContractRateCard[] = Array.isArray(parsed.contractRateCards)
      ? parsed.contractRateCards.filter(isValidContractRateCard)
      : []

    const validCustomPolicies: CustomPolicyRule[] = Array.isArray(parsed.customPolicies)
      ? parsed.customPolicies.filter(isValidCustomPolicyRule)
      : []

    const validRuleConfig = sanitizeSharedRuleConfig(parsed.auditRuleConfig)
    const hasAnyContent =
      includedKinds.length > 0 ||
      validRateCards.length > 0 ||
      validCustomPolicies.length > 0 ||
      Boolean(validRuleConfig)

    if (!hasAnyContent && issues.length === 0) {
      issues.push({
        path: '$.overrides',
        messageZh: '分享链接中未包含任何自定义规则包、协议价目表、企业红线或规则配置内容。',
        messageEn: 'Share link contains no rule packs, contract rate cards, company policies, or rule config.',
      })
    }

    return {
      valid: issues.length === 0 && hasAnyContent,
      bundle: {
        v: 1,
        teamNote: typeof parsed.teamNote === 'string' ? parsed.teamNote : undefined,
        sharedAt: typeof parsed.sharedAt === 'string' ? parsed.sharedAt : '',
        overrides: validOverrides,
        contractRateCards: validRateCards.length > 0 ? validRateCards : undefined,
        customPolicies: validCustomPolicies.length > 0 ? validCustomPolicies : undefined,
        auditRuleConfig: validRuleConfig,
      },
      validOverrides,
      validRateCards,
      validCustomPolicies,
      validRuleConfig,
      includedKinds,
      issues,
    }
  } catch (err) {
    return {
      valid: false,
      validOverrides: {},
      validRateCards: [],
      validCustomPolicies: [],
      includedKinds: [],
      issues: [
        {
          path: '$',
          messageZh: `分享链接解码失败：${err instanceof Error ? err.message : '链接已截断或损坏'}`,
          messageEn: `Failed to decode share link: ${err instanceof Error ? err.message : 'Corrupted or truncated link'}`,
        },
      ],
    }
  }
}
