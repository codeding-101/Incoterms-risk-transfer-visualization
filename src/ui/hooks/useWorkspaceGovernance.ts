import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import {
  loadCustomRulesPackOverrides,
  saveCustomRulesPackOverrides,
  type RulePackKind,
} from '@/rules/rulePackValidator'
import {
  countCustomizedThresholds,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'
import type { BillLineItem, CustomPolicyRule, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import {
  learnChargeAlias,
  mergeTaxonomyWithDefaults,
  removeLearnedAlias,
} from '@/domain/normalizer/aliasLearner'
import {
  DEFAULT_CONTRACT_RATE_CARDS,
  deleteContractRateCard,
  loadContractRateCards,
  saveContractRateCards,
  upsertContractRateCard,
} from '@/storage/contractRateCards'
import {
  DEFAULT_CUSTOM_POLICY_PRESETS,
  deleteCustomPolicy,
  loadCustomPolicies,
  saveCustomPolicies,
  toggleCustomPolicy,
  upsertCustomPolicy,
} from '@/storage/customPolicies'
import {
  loadAuditRuleConfig,
  resetAuditRuleConfig,
  saveAuditRuleConfig,
  toggleRuleEnabledInConfig,
  updateRuleThresholdInConfig,
} from '@/storage/ruleConfig'
import type { DecodedRuleShareResult } from '@/storage/shareLink'
import type { WorkspaceRestoreSummary } from '@/storage/workspaceBackup'
import type { Locale } from '../i18n'

const SHARE_HASH_PREFIX = '#fl-rules='

interface UseWorkspaceGovernanceParams {
  locale: Locale
  showToast: (msg: string) => void
  onSyncFxThresholdToShipment: (bps: number) => void
  onLedgerRestored: (records: WorkspaceRestoreSummary['ledgerRecords']) => void
}

export function useWorkspaceGovernance({
  locale,
  showToast,
  onSyncFxThresholdToShipment,
  onLedgerRestored,
}: UseWorkspaceGovernanceParams) {
  const [customRuleOverrides, setCustomRuleOverrides] = useState<Partial<RulesPack>>(() =>
    loadCustomRulesPackOverrides(),
  )
  const [contractRateCards, setContractRateCards] = useState<ContractRateCard[]>(() =>
    loadContractRateCards(),
  )
  const [customPolicies, setCustomPolicies] = useState<CustomPolicyRule[]>(() =>
    loadCustomPolicies(),
  )
  const [ruleConfig, setRuleConfig] = useState<AuditRuleConfig>(() => loadAuditRuleConfig())
  const [pendingSharedRules, setPendingSharedRules] = useState<DecodedRuleShareResult | null>(null)

  const customThresholdCount = useMemo(
    () => countCustomizedThresholds(ruleConfig),
    [ruleConfig],
  )
  const activePolicyCount = useMemo(
    () => customPolicies.filter((p) => p.enabled).length,
    [customPolicies],
  )
  const activeRulesPack = useMemo<RulesPack>(
    () => ({
      ...DEFAULT_RULES_PACK,
      ...customRuleOverrides,
      taxonomy: customRuleOverrides.taxonomy
        ? mergeTaxonomyWithDefaults(customRuleOverrides.taxonomy, DEFAULT_RULES_PACK.taxonomy)
        : DEFAULT_RULES_PACK.taxonomy,
    }),
    [customRuleOverrides],
  )

  // Lazy zero-server team rule pack share link listener (#fl-rules=...)
  useEffect(() => {
    const inspectHash = () => {
      const hash = window.location.hash
      if (!hash.startsWith(SHARE_HASH_PREFIX)) return
      void import('@/storage/shareLink').then(({ decodeRuleShareHash }) =>
        decodeRuleShareHash(hash, DEFAULT_RULES_PACK).then((res) => {
          if (res) setPendingSharedRules(res)
        }),
      )
    }
    inspectHash()
    window.addEventListener('hashchange', inspectHash)
    return () => window.removeEventListener('hashchange', inspectHash)
  }, [])

  const clearShareHash = () => {
    setPendingSharedRules(null)
    if (window.location.hash.startsWith(SHARE_HASH_PREFIX)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    }
  }

  const handleApplyRuleOverride = (kind: RulePackKind, data: RulesPack[RulePackKind]) => {
    setCustomRuleOverrides((prev) => {
      const next = { ...prev, [kind]: data }
      saveCustomRulesPackOverrides(next)
      return next
    })
  }

  const handleResetRuleOverride = (kind?: RulePackKind) => {
    setCustomRuleOverrides((prev) => {
      if (!kind) {
        saveCustomRulesPackOverrides({})
        return {}
      }
      const next = { ...prev }
      delete next[kind]
      saveCustomRulesPackOverrides(next)
      return next
    })
  }

  const handleApplySharedRules = () => {
    if (!pendingSharedRules?.valid) return
    if (pendingSharedRules.includedKinds.length > 0) {
      setCustomRuleOverrides((prev) => {
        const next = { ...prev, ...pendingSharedRules.validOverrides }
        saveCustomRulesPackOverrides(next)
        return next
      })
    }
    if (pendingSharedRules.validRateCards.length > 0) {
      setContractRateCards((prev) => {
        let merged = [...prev]
        for (const card of pendingSharedRules.validRateCards) {
          merged = upsertContractRateCard(merged, card)
        }
        return merged
      })
    }
    if (pendingSharedRules.validCustomPolicies.length > 0) {
      setCustomPolicies((prev) => {
        let merged = [...prev]
        for (const pol of pendingSharedRules.validCustomPolicies) {
          merged = upsertCustomPolicy(merged, pol)
        }
        return merged
      })
    }
    if (pendingSharedRules.validRuleConfig) {
      const saved = saveAuditRuleConfig(pendingSharedRules.validRuleConfig)
      setRuleConfig(saved)
      if (saved.thresholds.fxMarkupThresholdBps !== undefined) {
        onSyncFxThresholdToShipment(saved.thresholds.fxMarkupThresholdBps)
      }
    }
    clearShareHash()
  }

  const handleLearnChargeAlias = (canonicalId: string, rawAlias: string) => {
    const res = learnChargeAlias(activeRulesPack.taxonomy, canonicalId, rawAlias)
    if (!res.added) return
    handleApplyRuleOverride('taxonomy', res.taxonomy)
    const targetEntry = res.taxonomy.charges.find((c) => c.id === canonicalId)
    showToast(
      locale === 'zh'
        ? `已永久归类学习：「${res.normalizedAlias}」→ ${targetEntry?.nameZh ?? canonicalId}，R1–R20 已即时重算`
        : `Learned alias "${res.normalizedAlias}" → ${targetEntry?.nameEn ?? canonicalId}; R1–R20 re-evaluated`,
    )
  }

  const handleRemoveLearnedAlias = (canonicalId: string, alias: string) => {
    const res = removeLearnedAlias(
      activeRulesPack.taxonomy,
      DEFAULT_RULES_PACK.taxonomy,
      canonicalId,
      alias,
    )
    if (!res.removed) return
    handleApplyRuleOverride('taxonomy', res.taxonomy)
  }

  const handleToggleRuleEnabled = (ruleId: string) => {
    setRuleConfig((prev) => toggleRuleEnabledInConfig(prev, ruleId))
  }

  const handleUpdateRuleThreshold = <K extends keyof AuditRuleThresholds>(
    key: K,
    value: number,
  ) => {
    setRuleConfig((prev) => updateRuleThresholdInConfig(prev, key, value))
    if (key === 'fxMarkupThresholdBps') {
      onSyncFxThresholdToShipment(Math.round(value))
    }
  }

  const handleResetRuleConfig = () => {
    setRuleConfig(resetAuditRuleConfig())
    onSyncFxThresholdToShipment(150)
  }

  const syncFxThresholdFromShipment = (bps: number) => {
    setRuleConfig((prev) => updateRuleThresholdInConfig(prev, 'fxMarkupThresholdBps', bps))
  }

  const handleUpsertPolicy = (
    pol: Omit<CustomPolicyRule, 'id' | 'updatedAt'> & { id?: string },
  ) => {
    setCustomPolicies((prev) => upsertCustomPolicy(prev, pol))
  }

  const handleTogglePolicy = (id: string) => {
    setCustomPolicies((prev) => toggleCustomPolicy(prev, id))
  }

  const handleDeletePolicy = (id: string) => {
    setCustomPolicies((prev) => deleteCustomPolicy(prev, id))
  }

  const handleResetPolicies = () => {
    const fresh = DEFAULT_CUSTOM_POLICY_PRESETS.map((p) => ({ ...p }))
    setCustomPolicies(saveCustomPolicies(fresh))
  }

  const handleUpsertRateCard = (
    card: Omit<ContractRateCard, 'id' | 'updatedAt'> & { id?: string },
  ) => {
    setContractRateCards((prev) => upsertContractRateCard(prev, card))
  }

  const handleDeleteRateCard = (id: string) => {
    setContractRateCards((prev) => deleteContractRateCard(prev, id))
  }

  const handleResetRateCards = () => {
    const fresh = DEFAULT_CONTRACT_RATE_CARDS.map((c) => ({
      ...c,
      items: c.items.map((i) => ({ ...i })),
    }))
    setContractRateCards(saveContractRateCards(fresh))
  }

  const handleSaveContractRateCard = (
    name: string,
    items: QuoteBaselineItem[],
    ctxShipment: ShipmentContext,
  ) => {
    setContractRateCards((prev) =>
      upsertContractRateCard(prev, {
        name,
        forwarderName: ctxShipment.forwarderName || name,
        originPortCode: ctxShipment.originPortCode,
        transportMode: ctxShipment.transportMode,
        containerSize: ctxShipment.containerSize,
        fxMarkupLimitBps: ctxShipment.fxMarkupThresholdBps ?? 150,
        items: items.map((i) => ({ ...i })),
      }),
    )
  }

  const handleRestoreWorkspace = (summary: WorkspaceRestoreSummary) => {
    setCustomRuleOverrides(summary.customRuleOverrides)
    onLedgerRestored(summary.ledgerRecords)
    setContractRateCards(summary.contractRateCards)
    setCustomPolicies(summary.customPolicies)
    setRuleConfig(summary.auditRuleConfig)
    if (summary.auditRuleConfig.thresholds.fxMarkupThresholdBps !== undefined) {
      onSyncFxThresholdToShipment(summary.auditRuleConfig.thresholds.fxMarkupThresholdBps)
    }
  }

  const handleQuickBlockLine = (item: BillLineItem, canonicalId: string | null) => {
    const trimmedName = item.rawName.trim()
    if (!trimmedName) return
    setCustomPolicies((prev) => {
      const alreadyExists = prev.some(
        (p) =>
          p.enabled &&
          p.action === 'BLOCK_CHARGE' &&
          ((canonicalId && p.canonicalId === canonicalId) ||
            (!canonicalId && p.keywordPattern?.toLowerCase() === trimmedName.toLowerCase())),
      )
      if (alreadyExists) return prev
      return upsertCustomPolicy(prev, {
        name: locale === 'zh' ? `禁收「${trimmedName}」` : `Block "${trimmedName}"`,
        enabled: true,
        action: 'BLOCK_CHARGE',
        severity: 'error',
        canonicalId: canonicalId ?? undefined,
        keywordPattern: canonicalId ? undefined : trimmedName,
        policyNote:
          locale === 'zh'
            ? '从账单明细一键加入的企业永久禁收红线'
            : 'Quick-blocked from invoice line into permanent company policy',
      })
    })
    showToast(
      locale === 'zh'
        ? `已加入企业 R14 禁收红线：「${trimmedName}」`
        : `Added R14 block policy for "${trimmedName}"`,
    )
  }

  const customRuleBadgeCount =
    Object.keys(customRuleOverrides).length +
    activePolicyCount +
    ruleConfig.disabledRuleIds.length +
    customThresholdCount

  return {
    customRuleOverrides,
    contractRateCards,
    customPolicies,
    ruleConfig,
    activeRulesPack,
    customThresholdCount,
    activePolicyCount,
    customRuleBadgeCount,
    pendingSharedRules,
    clearShareHash,
    handleApplySharedRules,
    handleApplyRuleOverride,
    handleResetRuleOverride,
    handleLearnChargeAlias,
    handleRemoveLearnedAlias,
    handleToggleRuleEnabled,
    handleUpdateRuleThreshold,
    handleResetRuleConfig,
    syncFxThresholdFromShipment,
    handleUpsertPolicy,
    handleTogglePolicy,
    handleDeletePolicy,
    handleResetPolicies,
    handleUpsertRateCard,
    handleDeleteRateCard,
    handleResetRateCards,
    handleSaveContractRateCard,
    handleRestoreWorkspace,
    handleQuickBlockLine,
  }
}
