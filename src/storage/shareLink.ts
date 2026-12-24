import type { RulesPack } from '@/rules/types'
import {
  validateRulePackJson,
  type RulePackKind,
  type RuleValidationIssue,
} from '@/rules/rulePackValidator'

export const SHARE_HASH_PREFIX = '#fl-rules='

export interface SharedRulePackBundle {
  v: 1
  teamNote?: string
  sharedAt: string
  overrides: Partial<RulesPack>
}

export interface DecodedRuleShareResult {
  valid: boolean
  bundle?: SharedRulePackBundle
  validOverrides: Partial<RulesPack>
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
 * Encodes custom rule pack overrides into a zero-server URL `#hash` string using browser-native gzip.
 * Because URL fragments (`#...`) are never transmitted over HTTP, team tariffs remain 100% local-first.
 */
export async function encodeRuleShareHash(
  overrides: Partial<RulesPack>,
  teamNote?: string,
): Promise<string> {
  const payload: SharedRulePackBundle = {
    v: 1,
    teamNote: teamNote?.trim() || undefined,
    sharedAt: new Date().toISOString().slice(0, 10),
    overrides,
  }
  const utf8 = new TextEncoder().encode(JSON.stringify(payload))

  if (typeof CompressionStream !== 'undefined') {
    const compressed = await gzipCompress(utf8)
    return `${SHARE_HASH_PREFIX}gz.${bytesToBase64Url(compressed)}`
  }
  return `${SHARE_HASH_PREFIX}raw.${bytesToBase64Url(utf8)}`
}

/**
 * Decodes and strictly validates a `#fl-rules=...` share hash against FreightLint's rule pack schema.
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

    if (includedKinds.length === 0 && issues.length === 0) {
      issues.push({
        path: '$.overrides',
        messageZh: '分享链接中未包含任何自定义规则包内容。',
        messageEn: 'Share link contains no rule pack overrides.',
      })
    }

    return {
      valid: issues.length === 0 && includedKinds.length > 0,
      bundle: {
        v: 1,
        teamNote: typeof parsed.teamNote === 'string' ? parsed.teamNote : undefined,
        sharedAt: typeof parsed.sharedAt === 'string' ? parsed.sharedAt : '',
        overrides: validOverrides,
      },
      validOverrides,
      includedKinds,
      issues,
    }
  } catch (err) {
    return {
      valid: false,
      validOverrides: {},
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
