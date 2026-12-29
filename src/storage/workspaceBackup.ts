import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import {
  saveCustomRulesPackOverrides,
  validateRulePackJson,
  type RulePackKind,
} from '@/rules/rulePackValidator'
import type { SavedMappingPreset } from '@/importers/tabularTypes'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import {
  resolveRuleThresholds,
  RULE_CATALOG,
  type AuditRuleConfig,
} from '@/domain/audit/ruleConfig'
import type { CustomPolicyRule } from '@/domain/audit/types'
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVaultJson,
  type EncryptedVaultEnvelope,
} from '@/domain/primitives/encryptedVault'
import {
  listLedgerRecords,
  restoreLedgerBackup,
  type LedgerRecord,
} from './auditLedger'
import { loadMappingPresets, replaceMappingPresets } from './mappingPresets'
import {
  isValidContractRateCard,
  loadContractRateCards,
  saveContractRateCards,
} from './contractRateCards'
import {
  isValidCustomPolicyRule,
  loadCustomPolicies,
  saveCustomPolicies,
} from './customPolicies'
import { loadAuditRuleConfig, saveAuditRuleConfig } from './ruleConfig'

const VALID_RULE_IDS = new Set(RULE_CATALOG.map((r) => r.ruleId))

function sanitizeRuleConfig(raw: unknown): AuditRuleConfig | null {
  if (!raw || typeof raw !== 'object') return null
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
  const sanitizedThresholds: AuditRuleConfig['thresholds'] = {}
  for (const [k, v] of Object.entries(rawThresholds)) {
    if (k in resolved && typeof v === 'number' && Number.isFinite(v)) {
      const key = k as keyof typeof resolved
      sanitizedThresholds[key] = resolved[key]
    }
  }
  return { disabledRuleIds, thresholds: sanitizedThresholds }
}

export interface WorkspaceBackupSnapshot {
  schema: 'freightlint-workspace-backup'
  version: 1
  exportedAt: string
  ledgerRecords: LedgerRecord[]
  mappingPresets: SavedMappingPreset[]
  customRuleOverrides: Partial<RulesPack>
  contractRateCards?: ContractRateCard[]
  customPolicies?: CustomPolicyRule[]
  auditRuleConfig?: AuditRuleConfig
}

export interface WorkspaceRestoreSummary {
  ledgerCount: number
  presetCount: number
  rateCardCount: number
  policyCount: number
  ruleOverrideKinds: RulePackKind[]
  customRuleOverrides: Partial<RulesPack>
  ledgerRecords: LedgerRecord[]
  contractRateCards: ContractRateCard[]
  customPolicies: CustomPolicyRule[]
  auditRuleConfig: AuditRuleConfig
}

/**
 * Exports the entire local FreightLint workspace (IndexedDB ledger + column mapping presets +
 * custom rule packs + saved contract rate cards + custom enterprise policies) as a single portable JSON file.
 */
export async function buildWorkspaceBackup(
  customRuleOverrides: Partial<RulesPack>,
): Promise<WorkspaceBackupSnapshot> {
  const ledgerRecords = await listLedgerRecords().catch(() => [])
  const mappingPresets = loadMappingPresets()
  const contractRateCards = loadContractRateCards()
  const customPolicies = loadCustomPolicies()
  const auditRuleConfig = loadAuditRuleConfig()
  return {
    schema: 'freightlint-workspace-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    ledgerRecords,
    mappingPresets,
    customRuleOverrides,
    contractRateCards,
    customPolicies,
    auditRuleConfig,
  }
}

/**
 * Validates and restores a full FreightLint workspace backup snapshot locally.
 */
export async function restoreWorkspaceBackup(
  rawJson: string,
): Promise<WorkspaceRestoreSummary> {
  const parsed = JSON.parse(rawJson) as Partial<WorkspaceBackupSnapshot>
  if (!parsed || parsed.schema !== 'freightlint-workspace-backup' || parsed.version !== 1) {
    throw new Error('Invalid FreightLint workspace backup format')
  }

  // Validate and restore rule pack overrides safely
  const validOverrides: Partial<RulesPack> = {}
  const ruleOverrideKinds: RulePackKind[] = []
  let runningPack: RulesPack = { ...DEFAULT_RULES_PACK }
  const orderedKinds: RulePackKind[] = ['taxonomy', 'incoterms', 'portBenchmarks', 'ddTariffs']

  if (parsed.customRuleOverrides && typeof parsed.customRuleOverrides === 'object') {
    for (const kind of orderedKinds) {
      const candidate = parsed.customRuleOverrides[kind]
      if (candidate === undefined) continue
      const res = validateRulePackJson(kind, candidate, runningPack)
      if (res.valid && res.data) {
        ;(validOverrides as Record<string, unknown>)[kind] = res.data
        runningPack = { ...runningPack, [kind]: res.data }
        ruleOverrideKinds.push(kind)
      }
    }
  }
  saveCustomRulesPackOverrides(validOverrides)

  // Validate and restore mapping presets safely
  const presets: SavedMappingPreset[] = Array.isArray(parsed.mappingPresets)
    ? parsed.mappingPresets.filter(
        (p): p is SavedMappingPreset =>
          Boolean(
            p &&
              typeof p === 'object' &&
              typeof p.id === 'string' &&
              typeof p.name === 'string' &&
              p.mapping &&
              typeof p.mapping === 'object' &&
              typeof p.mapping.headerRowIndex === 'number' &&
              p.mapping.columns &&
              typeof p.mapping.columns === 'object',
          ),
      )
    : []
  replaceMappingPresets(presets)

  // Restore IndexedDB ledger records
  let ledgerRecords: LedgerRecord[] = []
  if (Array.isArray(parsed.ledgerRecords) && parsed.ledgerRecords.length > 0) {
    ledgerRecords = await restoreLedgerBackup(parsed.ledgerRecords, 'replace')
  } else {
    ledgerRecords = await listLedgerRecords().catch(() => [])
  }

  // Validate and restore saved contract rate cards safely
  let contractRateCards = loadContractRateCards()
  if (Array.isArray(parsed.contractRateCards)) {
    const validCards = parsed.contractRateCards.filter(isValidContractRateCard)
    if (validCards.length > 0) {
      contractRateCards = saveContractRateCards(validCards)
    }
  }

  // Validate and restore custom enterprise policies safely
  let customPolicies = loadCustomPolicies()
  if (Array.isArray(parsed.customPolicies)) {
    const validPolicies = parsed.customPolicies.filter(isValidCustomPolicyRule)
    customPolicies = saveCustomPolicies(validPolicies)
  }

  // Validate and restore R1-R20 rule engine toggles & thresholds safely
  let auditRuleConfig = loadAuditRuleConfig()
  const sanitizedCfg = sanitizeRuleConfig(parsed.auditRuleConfig)
  if (sanitizedCfg) {
    auditRuleConfig = saveAuditRuleConfig(sanitizedCfg)
  }

  return {
    ledgerCount: ledgerRecords.length,
    presetCount: presets.length,
    rateCardCount: contractRateCards.length,
    policyCount: customPolicies.length,
    ruleOverrideKinds,
    customRuleOverrides: validOverrides,
    ledgerRecords,
    contractRateCards,
    customPolicies,
    auditRuleConfig,
  }
}

/**
 * Exports an AES-256-GCM passphrase-encrypted `.flvault` snapshot of the entire local workspace.
 */
export async function exportEncryptedWorkspaceVault(
  customRuleOverrides: Partial<RulesPack>,
  passphrase: string,
  options?: { iterations?: number },
): Promise<{ snapshot: WorkspaceBackupSnapshot; envelope: EncryptedVaultEnvelope }> {
  const snapshot = await buildWorkspaceBackup(customRuleOverrides)
  const envelope = await encryptVaultPayload(JSON.stringify(snapshot), passphrase, options)
  return { snapshot, envelope }
}

/**
 * Automatically detects and restores either a plaintext `.json` backup or an encrypted `.flvault` vault.
 */
export async function restoreWorkspaceBackupOrVault(
  rawText: string,
  passphrase?: string,
): Promise<WorkspaceRestoreSummary & { wasEncrypted: boolean }> {
  if (isEncryptedVaultJson(rawText)) {
    const decrypted = await decryptVaultPayload(rawText, passphrase ?? '')
    const restored = await restoreWorkspaceBackup(decrypted)
    return { ...restored, wasEncrypted: true }
  }
  const restored = await restoreWorkspaceBackup(rawText)
  return { ...restored, wasEncrypted: false }
}
