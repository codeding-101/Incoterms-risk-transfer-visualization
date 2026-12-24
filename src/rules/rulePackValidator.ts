import { parseIsoDate } from '@/domain/primitives/isoDate'
import type {
  ChargeTaxonomyPack,
  DDTariffsPack,
  IncotermCode,
  IncotermsMatrixPack,
  PortBenchmarksPack,
  RulesPack,
} from '@/rules/types'

export type RulePackKind = 'taxonomy' | 'incoterms' | 'portBenchmarks' | 'ddTariffs'

export interface RuleValidationIssue {
  path: string
  messageZh: string
  messageEn: string
}

export interface RuleValidationResult<T = unknown> {
  valid: boolean
  issues: RuleValidationIssue[]
  data?: T
}

const VALID_CURRENCIES = new Set(['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY'])
const VALID_UNITS = new Set([
  'per_bl',
  'per_container',
  'per_cbm',
  'per_kg',
  'per_day',
  'per_shipment',
  'percentage',
  'flexible',
])
const ALL_INCOTERMS: IncotermCode[] = [
  'EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP',
]
const REQUIRED_STAGES = [
  'origin_local',
  'export_customs',
  'security_filing',
  'main_carriage',
  'main_surcharge',
  'insurance',
  'destination_local',
  'import_customs',
  'import_duties',
  'destination_delivery',
] as const

const STORAGE_KEY = 'freightlint:custom-rules-pack:v1'

function isObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

export function validateRulePackJson(
  kind: RulePackKind,
  raw: unknown,
  currentPack: RulesPack,
): RuleValidationResult {
  const issues: RuleValidationIssue[] = []

  if (!isObject(raw)) {
    return {
      valid: false,
      issues: [{ path: '$', messageZh: '根节点必须是 JSON 对象', messageEn: 'Root must be a JSON object' }],
    }
  }

  if (typeof raw.version !== 'string' || !raw.version.trim()) {
    issues.push({ path: '$.version', messageZh: '缺少 version 版本号字符串', messageEn: 'Missing string version' })
  }

  if (kind === 'taxonomy') {
    if (!Array.isArray(raw.charges) || raw.charges.length === 0) {
      issues.push({ path: '$.charges', messageZh: 'charges 必须是非空数组', messageEn: 'charges must be a non-empty array' })
    } else {
      const seen = new Set<string>()
      raw.charges.forEach((c, idx) => {
        const p = `$.charges[${idx}]`
        if (!isObject(c)) {
          issues.push({ path: p, messageZh: '条目必须是对象', messageEn: 'Entry must be an object' })
          return
        }
        if (typeof c.id !== 'string' || !c.id.trim()) {
          issues.push({ path: `${p}.id`, messageZh: '缺少有效 id', messageEn: 'Missing charge id' })
        } else if (seen.has(c.id)) {
          issues.push({ path: `${p}.id`, messageZh: `重复科目 id: ${c.id}`, messageEn: `Duplicate charge id: ${c.id}` })
        } else {
          seen.add(c.id)
        }
        if (typeof c.nameZh !== 'string' || !c.nameZh.trim() || typeof c.nameEn !== 'string' || !c.nameEn.trim()) {
          issues.push({ path: p, messageZh: '必须同时提供 nameZh 与 nameEn', messageEn: 'Both nameZh and nameEn are required' })
        }
        if (!Array.isArray(c.aliases) || c.aliases.length === 0) {
          issues.push({ path: `${p}.aliases`, messageZh: 'aliases 必须为非空字符串数组', messageEn: 'aliases must be a non-empty array' })
        }
        if (!VALID_UNITS.has(String(c.expectedUnitFcl)) || !VALID_UNITS.has(String(c.expectedUnitLcl))) {
          issues.push({ path: p, messageZh: 'expectedUnitFcl / expectedUnitLcl 单位不合法', messageEn: 'Invalid expectedUnitFcl or expectedUnitLcl' })
        }
      })

      // Check includesCharges referential integrity
      raw.charges.forEach((c, idx) => {
        if (isObject(c) && Array.isArray(c.includesCharges)) {
          for (const refId of c.includesCharges) {
            if (typeof refId !== 'string' || !seen.has(refId)) {
              issues.push({
                path: `$.charges[${idx}].includesCharges`,
                messageZh: `引用的科目 id 不存在: ${String(refId)}`,
                messageEn: `Referenced charge id does not exist: ${String(refId)}`,
              })
            }
          }
        }
      })
    }
    return { valid: issues.length === 0, issues, data: issues.length === 0 ? (raw as unknown as ChargeTaxonomyPack) : undefined }
  }

  if (kind === 'incoterms') {
    if (!isObject(raw.terms)) {
      issues.push({ path: '$.terms', messageZh: '缺少 terms 映射对象', messageEn: 'Missing terms object' })
    } else {
      for (const term of ALL_INCOTERMS) {
        const entry = raw.terms[term]
        if (!isObject(entry) || !isObject(entry.stages)) {
          issues.push({ path: `$.terms.${term}`, messageZh: `缺少 Incoterm 术语 ${term} 或 stages`, messageEn: `Missing term ${term} or stages` })
          continue
        }
        for (const st of REQUIRED_STAGES) {
          const val = entry.stages[st]
          if (val !== 'seller' && val !== 'buyer' && val !== 'negotiable') {
            issues.push({
              path: `$.terms.${term}.stages.${st}`,
              messageZh: `阶段值必须为 seller / buyer / negotiable`,
              messageEn: `Stage must be seller, buyer, or negotiable`,
            })
          }
        }
      }
    }
    return { valid: issues.length === 0, issues, data: issues.length === 0 ? (raw as unknown as IncotermsMatrixPack) : undefined }
  }

  if (kind === 'portBenchmarks') {
    const validChargeIds = new Set(currentPack.taxonomy.charges.map((c) => c.id))
    if (!isObject(raw.ports) || Object.keys(raw.ports).length === 0) {
      issues.push({ path: '$.ports', messageZh: 'ports 必须包含至少一个港口', messageEn: 'ports must contain at least one port' })
    } else {
      for (const [portCode, portObj] of Object.entries(raw.ports)) {
        if (!isObject(portObj) || !isObject(portObj.benchmarks)) {
          issues.push({ path: `$.ports.${portCode}`, messageZh: '港口对象缺少 benchmarks', messageEn: 'Port entry missing benchmarks' })
          continue
        }
        for (const bucket of ['20GP', '40HQ', 'LCL']) {
          const bucketObj = portObj.benchmarks[bucket]
          if (!isObject(bucketObj)) {
            issues.push({ path: `$.ports.${portCode}.benchmarks.${bucket}`, messageZh: `缺少 ${bucket} 分组`, messageEn: `Missing ${bucket} bucket` })
            continue
          }
          for (const [chargeId, range] of Object.entries(bucketObj)) {
            const p = `$.ports.${portCode}.benchmarks.${bucket}.${chargeId}`
            if (!validChargeIds.has(chargeId)) {
              issues.push({
                path: p,
                messageZh: `科目 id "${chargeId}" 未在费用词典中定义`,
                messageEn: `Charge id "${chargeId}" not found in charge taxonomy`,
              })
            }
            if (!isObject(range)) {
              issues.push({ path: p, messageZh: '基准项必须是对象', messageEn: 'Benchmark range must be object' })
              continue
            }
            if (!VALID_CURRENCIES.has(String(range.currency))) {
              issues.push({ path: `${p}.currency`, messageZh: `无效币种 ${String(range.currency)}`, messageEn: `Invalid currency ${String(range.currency)}` })
            }
            const min = Number(range.min)
            const typical = Number(range.typical)
            const max = Number(range.max)
            if (!Number.isFinite(min) || !Number.isFinite(typical) || !Number.isFinite(max) || min > typical || typical > max) {
              issues.push({
                path: p,
                messageZh: `需满足 min (${min}) <= typical (${typical}) <= max (${max})`,
                messageEn: `Must satisfy min (${min}) <= typical (${typical}) <= max (${max})`,
              })
            }
          }
        }
      }
    }
    return { valid: issues.length === 0, issues, data: issues.length === 0 ? (raw as unknown as PortBenchmarksPack) : undefined }
  }

  // kind === 'ddTariffs'
  if (!isObject(raw.holidayPresets)) {
    issues.push({ path: '$.holidayPresets', messageZh: '缺少 holidayPresets 对象', messageEn: 'Missing holidayPresets object' })
  } else {
    for (const [hid, preset] of Object.entries(raw.holidayPresets)) {
      if (!isObject(preset) || !Array.isArray(preset.dates)) {
        issues.push({ path: `$.holidayPresets.${hid}`, messageZh: '假日预设必须含 dates 数组', messageEn: 'Holiday preset must contain dates array' })
        continue
      }
      for (const d of preset.dates) {
        try {
          parseIsoDate(String(d))
        } catch {
          issues.push({
            path: `$.holidayPresets.${hid}.dates`,
            messageZh: `无效 ISO 日期: ${String(d)}`,
            messageEn: `Invalid ISO date: ${String(d)}`,
          })
        }
      }
    }
  }

  if (!Array.isArray(raw.templates) || raw.templates.length === 0) {
    issues.push({ path: '$.templates', messageZh: 'templates 必须是非空数组', messageEn: 'templates must be a non-empty array' })
  } else {
    const presetIds = new Set(isObject(raw.holidayPresets) ? Object.keys(raw.holidayPresets) : [])
    raw.templates.forEach((tpl, idx) => {
      const p = `$.templates[${idx}]`
      if (!isObject(tpl)) {
        issues.push({ path: p, messageZh: '模板必须是对象', messageEn: 'Template must be an object' })
        return
      }
      if (!VALID_CURRENCIES.has(String(tpl.currency))) {
        issues.push({ path: `${p}.currency`, messageZh: '无效币种', messageEn: 'Invalid currency' })
      }
      if (tpl.holidayPresetId && !presetIds.has(String(tpl.holidayPresetId))) {
        issues.push({
          path: `${p}.holidayPresetId`,
          messageZh: `引用的假日预设不存在: ${String(tpl.holidayPresetId)}`,
          messageEn: `Unknown holidayPresetId: ${String(tpl.holidayPresetId)}`,
        })
      }
      const mode = tpl.mode
      const schedules = mode === 'combined' ? [tpl.combined] : [tpl.demurrage, tpl.detention]
      for (const sched of schedules) {
        if (!isObject(sched) || !Array.isArray(sched.tiers) || sched.tiers.length === 0) {
          issues.push({ path: p, messageZh: `模式 ${String(mode)} 缺少有效阶梯费率表`, messageEn: `Missing valid tiers for mode ${String(mode)}` })
        }
      }
    })
  }

  return { valid: issues.length === 0, issues, data: issues.length === 0 ? (raw as unknown as DDTariffsPack) : undefined }
}

export function loadCustomRulesPackOverrides(): Partial<RulesPack> {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis) || !globalThis.localStorage) {
      return {}
    }
    const raw = globalThis.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Partial<RulesPack>
  } catch {
    return {}
  }
}

export function saveCustomRulesPackOverrides(overrides: Partial<RulesPack>): void {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      if (Object.keys(overrides).length === 0) {
        globalThis.localStorage.removeItem(STORAGE_KEY)
      } else {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides))
      }
    }
  } catch {
    // Ignore quota errors cleanly
  }
}
