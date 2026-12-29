import { useMemo, useState } from 'react'
import { Cpu, Layers, ScrollText, ShieldAlert, Sliders, X } from 'lucide-react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import type { RulePackKind } from '@/rules/rulePackValidator'
import {
  DEFAULT_AUDIT_RULE_CONFIG,
  RULE_CATALOG,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'
import type { AuditReport, CustomPolicyRule, ShipmentContext } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import { listLearnedAliases } from '@/domain/normalizer/aliasLearner'
import type { ParsedChargeDraft } from '@/importers/textParser'
import type { WorkspaceRestoreSummary } from '@/storage/workspaceBackup'
import { ContractRateCardManager } from './ContractRateCardManager'
import { CustomPolicyManager } from './CustomPolicyManager'
import { RuleEngineConfigPanel } from './RuleEngineConfigPanel'
import { AiExtractorTab } from './settings/AiExtractorTab'
import { RulePacksAndBackupTab } from './settings/RulePacksAndBackupTab'
import type { Locale } from '../i18n'

interface SettingsAndExtensionsModalProps {
  locale: Locale
  initialTab?: 'engine' | 'rules' | 'contracts' | 'policies' | 'ai'
  activeRulesPack: RulesPack
  customOverrides: Partial<RulesPack>
  contractRateCards?: ContractRateCard[]
  customPolicies?: CustomPolicyRule[]
  ruleConfig?: AuditRuleConfig
  currentReport?: AuditReport
  shipment: ShipmentContext
  onToggleRule?: (ruleId: string) => void
  onUpdateRuleThreshold?: <K extends keyof AuditRuleThresholds>(key: K, value: number) => void
  onResetRuleConfig?: () => void
  onRemoveLearnedAlias?: (canonicalId: string, alias: string) => void
  onApplyRuleOverride: (kind: RulePackKind, data: RulesPack[RulePackKind]) => void
  onResetRuleOverride: (kind?: RulePackKind) => void
  onUpsertRateCard?: (card: Omit<ContractRateCard, 'id' | 'updatedAt'> & { id?: string }) => void
  onDeleteRateCard?: (id: string) => void
  onResetRateCards?: () => void
  onUpsertPolicy?: (policy: Omit<CustomPolicyRule, 'id' | 'updatedAt'> & { id?: string }) => void
  onTogglePolicy?: (id: string) => void
  onDeletePolicy?: (id: string) => void
  onResetPolicies?: () => void
  onRestoreWorkspace?: (summary: WorkspaceRestoreSummary) => void
  onApplyAiDrafts: (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => void
  onClose: () => void
}

export function SettingsAndExtensionsModal({
  locale,
  initialTab = 'rules',
  activeRulesPack,
  customOverrides,
  contractRateCards = [],
  customPolicies = [],
  ruleConfig = DEFAULT_AUDIT_RULE_CONFIG,
  currentReport,
  shipment,
  onToggleRule,
  onUpdateRuleThreshold,
  onResetRuleConfig,
  onRemoveLearnedAlias,
  onApplyRuleOverride,
  onResetRuleOverride,
  onUpsertRateCard,
  onDeleteRateCard,
  onResetRateCards,
  onUpsertPolicy,
  onTogglePolicy,
  onDeletePolicy,
  onResetPolicies,
  onRestoreWorkspace,
  onApplyAiDrafts,
  onClose,
}: SettingsAndExtensionsModalProps) {
  const [activeTab, setActiveTab] = useState<'engine' | 'rules' | 'contracts' | 'policies' | 'ai'>(
    initialTab,
  )
  const activePolicyCount = customPolicies.filter((p) => p.enabled).length
  const enabledRulesCount = RULE_CATALOG.length - ruleConfig.disabledRuleIds.length
  const overrideCount = Object.keys(customOverrides).length
  const learnedAliases = useMemo(
    () => listLearnedAliases(activeRulesPack.taxonomy, DEFAULT_RULES_PACK.taxonomy),
    [activeRulesPack.taxonomy],
  )

  const tabClass = (active: boolean) =>
    `inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
      active
        ? 'bg-zinc-950 text-white'
        : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
    }`

  const badgeClass = (active: boolean) =>
    `num-tabular rounded px-1.5 text-[10px] ${
      active ? 'bg-zinc-700 text-zinc-100' : 'bg-zinc-100 text-zinc-600'
    }`

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="extensions-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <h2
              id="extensions-modal-title"
              className="text-sm font-semibold tracking-tight text-zinc-950"
            >
              {locale === 'zh'
                ? '规则包配置、协议价目表、企业红线与可选扩展'
                : 'Rule Packs, Rate Cards, Policies & Optional Extensions'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {locale === 'zh'
                ? '基准规则 JSON 校验热加载、零服务器 #Hash 团队分享，以及纯可选本机 Ollama / BYOK 扫描件识别'
                : 'Hot-load validated custom JSON rule packs or extract scanned bills via local Ollama / BYOK'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Close"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200 bg-zinc-50 px-5 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('engine')}
            className={tabClass(activeTab === 'engine')}
          >
            <Sliders className="h-3.5 w-3.5" />
            {locale === 'zh' ? '规则详情与阈值 (R1–R20)' : 'Rules & Thresholds (R1–R20)'}
            <span className={badgeClass(activeTab === 'engine')}>
              {enabledRulesCount}/{RULE_CATALOG.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={tabClass(activeTab === 'rules')}
          >
            <Layers className="h-3.5 w-3.5" />
            {locale === 'zh' ? '规则包与备份' : 'Rule Packs & Backup'}
            {overrideCount > 0 && (
              <span className="num-tabular rounded bg-zinc-700 px-1.5 text-[10px] text-white">
                {overrideCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('contracts')}
            className={tabClass(activeTab === 'contracts')}
          >
            <ScrollText className="h-3.5 w-3.5" />
            {locale === 'zh' ? '协议价目表库' : 'Contract Rate Cards'}
            <span className={badgeClass(activeTab === 'contracts')}>
              {contractRateCards.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('policies')}
            className={tabClass(activeTab === 'policies')}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {locale === 'zh' ? '自定义红线 (R14)' : 'Policies (R14)'}
            <span className={badgeClass(activeTab === 'policies')}>{activePolicyCount}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ai')}
            className={tabClass(activeTab === 'ai')}
          >
            <Cpu className="h-3.5 w-3.5" />
            {locale === 'zh' ? '可选 Ollama / BYOK 扫描件识别' : 'Optional Ollama / BYOK Extractor'}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {activeTab === 'engine' && (
            <RuleEngineConfigPanel
              locale={locale}
              ruleConfig={ruleConfig}
              currentReport={currentReport}
              activePolicyCount={activePolicyCount}
              learnedAliases={learnedAliases}
              onRemoveLearnedAlias={onRemoveLearnedAlias}
              onToggleRule={(id) => onToggleRule?.(id)}
              onUpdateThreshold={(key, val) => onUpdateRuleThreshold?.(key, val)}
              onResetConfig={() => onResetRuleConfig?.()}
              onJumpToPolicies={() => setActiveTab('policies')}
            />
          )}

          {activeTab === 'rules' && (
            <RulePacksAndBackupTab
              locale={locale}
              activeRulesPack={activeRulesPack}
              customOverrides={customOverrides}
              contractRateCards={contractRateCards}
              customPolicies={customPolicies}
              ruleConfig={ruleConfig}
              onApplyRuleOverride={onApplyRuleOverride}
              onResetRuleOverride={onResetRuleOverride}
              onRestoreWorkspace={onRestoreWorkspace}
            />
          )}

          {activeTab === 'contracts' && (
            <ContractRateCardManager
              locale={locale}
              cards={contractRateCards}
              activeRulesPack={activeRulesPack}
              onUpsertCard={(card) => onUpsertRateCard?.(card)}
              onDeleteCard={(id) => onDeleteRateCard?.(id)}
              onResetDefaults={() => onResetRateCards?.()}
            />
          )}

          {activeTab === 'policies' && (
            <CustomPolicyManager
              locale={locale}
              policies={customPolicies}
              activeRulesPack={activeRulesPack}
              onUpsertPolicy={(pol) => onUpsertPolicy?.(pol)}
              onTogglePolicy={(id) => onTogglePolicy?.(id)}
              onDeletePolicy={(id) => onDeletePolicy?.(id)}
              onResetDefaults={() => onResetPolicies?.()}
            />
          )}

          {activeTab === 'ai' && (
            <AiExtractorTab
              locale={locale}
              activeRulesPack={activeRulesPack}
              shipment={shipment}
              onApplyAiDrafts={onApplyAiDrafts}
            />
          )}
        </div>
      </div>
    </div>
  )
}
