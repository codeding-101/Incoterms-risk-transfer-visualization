import {
  DEFAULT_AUDIT_RULE_CONFIG,
  resolveRuleThresholds,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'

const STORAGE_KEY = 'freightlint:audit-rule-config:v1'

export function loadAuditRuleConfig(): AuditRuleConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { disabledRuleIds: [], thresholds: {} }
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { disabledRuleIds: [], thresholds: {} }
    const parsed = JSON.parse(raw) as Partial<AuditRuleConfig>
    const disabledRuleIds = Array.isArray(parsed.disabledRuleIds)
      ? parsed.disabledRuleIds.filter((id): id is string => typeof id === 'string')
      : []
    const thresholds =
      parsed.thresholds && typeof parsed.thresholds === 'object' ? parsed.thresholds : {}
    return { disabledRuleIds, thresholds }
  } catch {
    return { disabledRuleIds: [], thresholds: {} }
  }
}

export function saveAuditRuleConfig(config: AuditRuleConfig): AuditRuleConfig {
  const sanitized: AuditRuleConfig = {
    disabledRuleIds: Array.from(new Set(config.disabledRuleIds)),
    thresholds: { ...config.thresholds },
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized))
    } catch {
      // ignore storage quota failures
    }
  }
  return sanitized
}

export function toggleRuleEnabledInConfig(
  current: AuditRuleConfig,
  ruleId: string,
): AuditRuleConfig {
  const exists = current.disabledRuleIds.includes(ruleId)
  const nextDisabled = exists
    ? current.disabledRuleIds.filter((id) => id !== ruleId)
    : [...current.disabledRuleIds, ruleId]
  return saveAuditRuleConfig({
    ...current,
    disabledRuleIds: nextDisabled,
  })
}

export function updateRuleThresholdInConfig<K extends keyof AuditRuleThresholds>(
  current: AuditRuleConfig,
  key: K,
  value: number,
): AuditRuleConfig {
  const merged: AuditRuleConfig = {
    ...current,
    thresholds: {
      ...current.thresholds,
      [key]: value,
    },
  }
  // Clamp cleanly via domain resolver
  const clamped = resolveRuleThresholds(merged)
  return saveAuditRuleConfig({
    ...current,
    thresholds: {
      ...current.thresholds,
      [key]: clamped[key],
    },
  })
}

export function resetAuditRuleConfig(): AuditRuleConfig {
  return saveAuditRuleConfig({
    disabledRuleIds: [...DEFAULT_AUDIT_RULE_CONFIG.disabledRuleIds],
    thresholds: {},
  })
}
