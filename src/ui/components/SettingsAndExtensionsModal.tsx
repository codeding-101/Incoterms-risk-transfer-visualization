import { useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  HardDriveDownload,
  ImagePlus,
  KeyRound,
  Layers,
  Link2,
  Lock,
  RotateCcw,
  ScrollText,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Upload,
  X,
} from 'lucide-react'
import { DEFAULT_RULES_PACK, type RulesPack } from '@/rules'
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import {
  DEFAULT_AUDIT_RULE_CONFIG,
  RULE_CATALOG,
  type AuditRuleConfig,
  type AuditRuleThresholds,
} from '@/domain/audit/ruleConfig'
import type { AuditReport, CustomPolicyRule } from '@/domain/audit/types'
import { listLearnedAliases } from '@/domain/normalizer/aliasLearner'
import { ContractRateCardManager } from './ContractRateCardManager'
import { CustomPolicyManager } from './CustomPolicyManager'
import { RuleEngineConfigPanel } from './RuleEngineConfigPanel'
import {
  validateRulePackJson,
  type RulePackKind,
  type RuleValidationIssue,
} from '@/rules/rulePackValidator'
import type { ShipmentContext } from '@/domain/audit/types'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import {
  AI_PROVIDER_PRESETS,
  loadAiSettings,
  saveAiSettings,
  type AiExtractorSettings,
  type AiProviderPreset,
} from '@/storage/aiSettings'
import { encodeRuleShareHash } from '@/storage/shareLink'
import { computeSpendIntelligence } from '@/domain/analytics/spendIntelligence'
import { isEncryptedVaultJson } from '@/domain/primitives/encryptedVault'
import {
  verifyEvidenceCodeOffline,
  type EvidenceVerificationResult,
} from '@/domain/primitives/evidenceVerifier'
import { computeLedgerAnalytics, listLedgerRecords } from '@/storage/auditLedger'
import {
  buildWorkspaceBackup,
  exportEncryptedWorkspaceVault,
  restoreWorkspaceBackupOrVault,
  type WorkspaceRestoreSummary,
} from '@/storage/workspaceBackup'
import { extractChargesWithAi } from '@/importers/aiExtractor'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { ParsedChargeDraft } from '@/importers/textParser'
import { UNIT_LABELS, type Locale } from '../i18n'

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

const RULE_PACK_META: Array<{
  kind: RulePackKind
  filename: string
  titleZh: string
  titleEn: string
  descZh: string
  descEn: string
}> = [
  {
    kind: 'taxonomy',
    filename: 'charge-taxonomy.json',
    titleZh: '国际物流费用暗语词典',
    titleEn: 'Freight Charge Taxonomy & Conflict Groups',
    descZh: '费用中英文别名、按票/按柜单位规范、All-In 覆盖项与互斥组',
    descEn: 'Charge aliases, per-B/L vs per-container conventions, and duplicate conflict groups',
  },
  {
    kind: 'portBenchmarks',
    filename: 'port-benchmarks.json',
    titleZh: '起运港港杂市场基准表',
    titleEn: 'Origin Port Local Benchmarks',
    descZh: '各港口 20GP / 40HQ / LCL 常见市场价格区间（支持自定义新增港口）',
    descEn: 'Market reference ceilings by port and 20GP / 40HQ / LCL mode',
  },
  {
    kind: 'ddTariffs',
    filename: 'dd-tariffs.json',
    titleZh: '船东 / 港口 D&D 阶梯费率模板',
    titleEn: 'Carrier / Port D&D Tariff Templates',
    descZh: '免箱期、阶梯日费率与港口法定假日预设（可导入公司合约费率）',
    descEn: 'Free days, tiered daily tariffs, and port holiday calendars',
  },
  {
    kind: 'incoterms',
    filename: 'incoterms-matrix.json',
    titleZh: 'Incoterms 2020 费用归属矩阵',
    titleEn: 'Incoterms 2020 Cost Allocation Matrix',
    descZh: '11 个贸易术语在 10 个物流费用阶段的买卖方归属边界',
    descEn: 'Seller / buyer / negotiable cost boundaries across all 11 Incoterms',
  },
]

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
  const learnedAliases = useMemo(
    () => listLearnedAliases(activeRulesPack.taxonomy, DEFAULT_RULES_PACK.taxonomy),
    [activeRulesPack.taxonomy],
  )

  // Rule Pack Manager state
  const ruleFileRef = useRef<HTMLInputElement>(null)
  const backupFileRef = useRef<HTMLInputElement>(null)
  const [uploadKind, setUploadKind] = useState<RulePackKind>('portBenchmarks')
  const [ruleStatus, setRuleStatus] = useState<{
    type: 'ok' | 'err'
    title: string
    issues?: RuleValidationIssue[]
  } | null>(null)

  // Team Share Link & Workspace Backup state
  const [teamNote, setTeamNote] = useState('')
  const [shareFallbackKind, setShareFallbackKind] = useState<RulePackKind>('portBenchmarks')
  const [generatedShareUrl, setGeneratedShareUrl] = useState<string | null>(null)
  const [shareCopied, setShareCopied] = useState(false)
  const [backupStatus, setBackupStatus] = useState<string | null>(null)
  const [vaultPassphrase, setVaultPassphrase] = useState('')
  const [verifyCodeInput, setVerifyCodeInput] = useState('')
  const [verifyResult, setVerifyResult] = useState<EvidenceVerificationResult | null>(null)

  // AI Extractor state
  const [aiSettings, setAiSettings] = useState<AiExtractorSettings>(() => loadAiSettings())
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [messyText, setMessyText] = useState('')
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [imageName, setImageName] = useState<string | null>(null)
  const [extracting, setExtracting] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiDrafts, setAiDrafts] = useState<ParsedChargeDraft[]>([])
  const imgInputRef = useRef<HTMLInputElement>(null)

  const taxonomyById = useMemo(
    () => new Map(activeRulesPack.taxonomy.charges.map((c) => [c.id, c])),
    [activeRulesPack.taxonomy.charges],
  )

  const getPackCountLabel = (kind: RulePackKind): string => {
    if (kind === 'taxonomy') {
      const n = activeRulesPack.taxonomy.charges.length
      return locale === 'zh' ? `${n} 个标准科目` : `${n} charges`
    }
    if (kind === 'portBenchmarks') {
      const n = Object.keys(activeRulesPack.portBenchmarks.ports).length
      return locale === 'zh' ? `${n} 个港口` : `${n} ports`
    }
    if (kind === 'ddTariffs') {
      const n = activeRulesPack.ddTariffs.templates.length
      return locale === 'zh' ? `${n} 套模板` : `${n} templates`
    }
    return locale === 'zh' ? '11 个术语' : '11 terms'
  }

  const handleExportRulePack = (kind: RulePackKind, filename: string) => {
    const json = JSON.stringify(activeRulesPack[kind], null, 2)
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    triggerLocalDownload(blob, filename)
  }

  const handleRuleFileSelected = async (file: File) => {
    setRuleStatus(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as unknown
      const res = validateRulePackJson(uploadKind, parsed, activeRulesPack)
      if (!res.valid || !res.data) {
        setRuleStatus({
          type: 'err',
          title:
            locale === 'zh'
              ? `规则包校验未通过（发现 ${res.issues.length} 处结构或引用错误）：`
              : `Validation failed (${res.issues.length} issue(s) found):`,
          issues: res.issues,
        })
        return
      }
      onApplyRuleOverride(uploadKind, res.data as RulesPack[typeof uploadKind])
      setRuleStatus({
        type: 'ok',
        title:
          locale === 'zh'
            ? `校验通过并已热加载自定义规则包（${file.name}），审计与 D&D 引擎已实时生效！`
            : `Validated & hot-loaded custom rule pack (${file.name}) into live engine!`,
      })
    } catch (err) {
      setRuleStatus({
        type: 'err',
        title:
          locale === 'zh'
            ? `JSON 解析失败：${err instanceof Error ? err.message : '无效 JSON 文件'}`
            : `JSON parse failed: ${err instanceof Error ? err.message : 'Invalid JSON'}`,
      })
    }
  }

  const handlePresetSwitch = (preset: AiProviderPreset) => {
    const meta = AI_PROVIDER_PRESETS[preset]
    const next: AiExtractorSettings = {
      ...aiSettings,
      preset,
      endpointUrl: meta.endpointUrl,
      model: meta.defaultModel,
    }
    setAiSettings(next)
  }

  const handleSaveAiSettings = () => {
    saveAiSettings(aiSettings)
    setSettingsSaved(true)
    setTimeout(() => setSettingsSaved(false), 1800)
  }

  const handleImagePick = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result)
        setImageName(file.name)
      }
    }
    reader.readAsDataURL(file)
  }

  const handleRunAiExtract = async () => {
    setExtracting(true)
    setAiError(null)
    try {
      const drafts = await extractChargesWithAi({
        settings: aiSettings,
        rawText: messyText,
        imageDataUrl: imageDataUrl ?? undefined,
        shipment,
        rulesPack: activeRulesPack,
      })
      if (drafts.length === 0) {
        setAiError(
          locale === 'zh'
            ? '模型未提取出有效费用行，请检查输入内容或切换视觉模型。'
            : 'Model returned 0 valid charge rows. Check your input or model.',
        )
      }
      setAiDrafts(drafts)
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : locale === 'zh'
            ? '调用直连接口失败，请确认 Ollama CORS / Endpoint URL / API Key 正确。'
            : 'Direct endpoint request failed. Check Endpoint URL, CORS, or API key.',
      )
    } finally {
      setExtracting(false)
    }
  }

  const overrideCount = Object.keys(customOverrides).length

  const handleGenerateShareLink = async () => {
    const payloadToShare: Partial<RulesPack> =
      overrideCount > 0
        ? customOverrides
        : { [shareFallbackKind]: activeRulesPack[shareFallbackKind] }

    const hash = await encodeRuleShareHash(
      payloadToShare,
      teamNote,
      contractRateCards.length > 0 ? contractRateCards : undefined,
      customPolicies.length > 0 ? customPolicies : undefined,
      ruleConfig,
    )
    const baseUrl = `${window.location.origin}${window.location.pathname}`
    const fullUrl = `${baseUrl}${hash}`
    setGeneratedShareUrl(fullUrl)
    try {
      await navigator.clipboard.writeText(fullUrl)
      setShareCopied(true)
      setTimeout(() => setShareCopied(false), 2000)
    } catch {
      // ignore clipboard permission blocks; user can still copy from input
    }
  }

  const handleExportFullBackup = async () => {
    setBackupStatus(null)
    try {
      const pass = vaultPassphrase.trim()
      if (pass.length > 0) {
        if (pass.length < 6) {
          setBackupStatus(
            locale === 'zh'
              ? '加密口令至少需要 6 位字符（留空则导出普通明文 JSON）。'
              : 'Passphrase must be at least 6 characters (leave blank for plaintext JSON).',
          )
          return
        }
        const { snapshot, envelope } = await exportEncryptedWorkspaceVault(customOverrides, pass)
        const blob = new Blob([JSON.stringify(envelope, null, 2)], {
          type: 'application/json;charset=utf-8',
        })
        triggerLocalDownload(
          blob,
          `freightlint-vault-${new Date().toISOString().slice(0, 10)}.flvault`,
        )
        setBackupStatus(
          locale === 'zh'
            ? `已导出 AES-256-GCM 加密保险箱 .flvault（含 ${snapshot.ledgerRecords.length} 条台账 + ${snapshot.contractRateCards?.length ?? 0} 套协议价 + ${snapshot.customPolicies?.length ?? 0} 条红线 · 指纹 ${envelope.plaintextDigestShort}）。`
            : `Exported AES-256-GCM encrypted .flvault (${snapshot.ledgerRecords.length} ledger records, ${snapshot.contractRateCards?.length ?? 0} rate cards, ${snapshot.customPolicies?.length ?? 0} policies · SHA-256 ${envelope.plaintextDigestShort}).`,
        )
        return
      }

      const snapshot = await buildWorkspaceBackup(customOverrides)
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: 'application/json;charset=utf-8',
      })
      triggerLocalDownload(
        blob,
        `freightlint-workspace-backup-${new Date().toISOString().slice(0, 10)}.json`,
      )
      setBackupStatus(
        locale === 'zh'
          ? `已导出明文全量备份（${snapshot.ledgerRecords.length} 条台账 + ${snapshot.mappingPresets.length} 套映射模板 + ${snapshot.contractRateCards?.length ?? 0} 套协议价目表 + ${snapshot.customPolicies?.length ?? 0} 条企业红线 + ${Object.keys(snapshot.customRuleOverrides).length} 项自定义规则）。`
          : `Exported backup (${snapshot.ledgerRecords.length} ledger items, ${snapshot.mappingPresets.length} presets, ${snapshot.contractRateCards?.length ?? 0} rate cards, ${snapshot.customPolicies?.length ?? 0} policies, ${Object.keys(snapshot.customRuleOverrides).length} rule overrides).`,
      )
    } catch (err) {
      setBackupStatus(
        locale === 'zh'
          ? `备份导出失败：${err instanceof Error ? err.message : '未知错误'}`
          : `Backup export failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      )
    }
  }

  const handleRestoreFullBackup = async (file: File) => {
    setBackupStatus(null)
    try {
      const text = await file.text()
      if (isEncryptedVaultJson(text) && !vaultPassphrase.trim()) {
        setBackupStatus(
          locale === 'zh'
            ? '检测到 AES-256-GCM 加密保险箱 (.flvault)：请先在上方输入解密口令，再重新选择文件恢复。'
            : 'Encrypted .flvault detected: enter your decryption passphrase above, then select the file again.',
        )
        return
      }
      const restored = await restoreWorkspaceBackupOrVault(text, vaultPassphrase.trim())
      onRestoreWorkspace?.(restored)
      setBackupStatus(
        locale === 'zh'
          ? `${restored.wasEncrypted ? '保险箱解密并恢复成功' : '恢复成功'}：已加载 ${restored.ledgerCount} 条台账、${restored.presetCount} 套列映射模板、${restored.rateCardCount} 套协议价目表、${restored.policyCount} 条企业红线与 ${restored.ruleOverrideKinds.length} 项规则包。`
          : `${restored.wasEncrypted ? 'Decrypted & restored .flvault' : 'Restored'}: ${restored.ledgerCount} ledger records, ${restored.presetCount} presets, ${restored.rateCardCount} rate cards, ${restored.policyCount} policies, and ${restored.ruleOverrideKinds.length} rule pack(s).`,
      )
    } catch (err) {
      setBackupStatus(
        locale === 'zh'
          ? `备份恢复失败：${err instanceof Error ? err.message : '无效备份文件或口令错误'}`
          : `Backup restore failed: ${err instanceof Error ? err.message : 'Invalid snapshot or wrong passphrase'}`,
      )
    }
  }

  const handleVerifyEvidenceStamp = async () => {
    const records = await listLedgerRecords().catch(() => [])
    const analytics = computeLedgerAnalytics(records)
    const spendIntel = computeSpendIntelligence(records, analytics.forwarderStats, activeRulesPack)
    const result = verifyEvidenceCodeOffline(verifyCodeInput, records, {
      rulesPack: activeRulesPack,
      customPolicies,
      cfoReportShortCode: spendIntel.evidenceStamp.shortCode,
    })
    setVerifyResult(result)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="extensions-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <h2 id="extensions-modal-title" className="text-sm font-semibold tracking-tight text-zinc-950">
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
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'engine'
                ? 'bg-zinc-950 text-white'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            {locale === 'zh' ? '规则详情与阈值 (R1–R20)' : 'Rules & Thresholds (R1–R20)'}
            <span
              className={`num-tabular rounded px-1.5 text-[10px] ${
                activeTab === 'engine'
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'bg-zinc-100 text-zinc-600'
              }`}
            >
              {enabledRulesCount}/{RULE_CATALOG.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rules')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'rules'
                ? 'bg-zinc-950 text-white'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
            }`}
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
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'contracts'
                ? 'bg-zinc-950 text-white'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
            }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            {locale === 'zh' ? '协议价目表库' : 'Contract Rate Cards'}
            <span
              className={`num-tabular rounded px-1.5 text-[10px] ${
                activeTab === 'contracts'
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'bg-zinc-100 text-zinc-600'
              }`}
            >
              {contractRateCards.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('policies')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'policies'
                ? 'bg-zinc-950 text-white'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {locale === 'zh' ? '自定义红线 (R14)' : 'Policies (R14)'}
            <span
              className={`num-tabular rounded px-1.5 text-[10px] ${
                activeTab === 'policies'
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'bg-zinc-100 text-zinc-600'
              }`}
            >
              {activePolicyCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ai')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'ai'
                ? 'bg-zinc-950 text-white'
                : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950'
            }`}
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
            <>
              <input
                ref={ruleFileRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void handleRuleFileSelected(f)
                  e.target.value = ''
                }}
              />

              {ruleStatus && (
                <div
                  className={`rounded-xl border p-3.5 text-xs ${
                    ruleStatus.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  <div className="flex items-start gap-2 font-semibold">
                    {ruleStatus.type === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    )}
                    <span>{ruleStatus.title}</span>
                  </div>
                  {ruleStatus.issues && ruleStatus.issues.length > 0 && (
                    <ul className="mt-2 list-disc space-y-1 pl-6 font-mono text-[11px]">
                      {ruleStatus.issues.slice(0, 8).map((iss, i) => (
                        <li key={i}>
                          <span className="font-bold">{iss.path}</span>:{' '}
                          {locale === 'zh' ? iss.messageZh : iss.messageEn}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(() => {
                  const freshness = evaluateRulesPackFreshness(activeRulesPack, customOverrides)
                  return RULE_PACK_META.map((meta) => {
                    const isCustom = Boolean(customOverrides[meta.kind])
                    const packFresh = freshness.packs[meta.kind]
                    const statusTag =
                      packFresh.status === 'custom'
                        ? { zh: '本地覆盖', en: 'Custom', cls: 'bg-zinc-950 text-white' }
                        : packFresh.status === 'stale'
                          ? { zh: '已超一年 · 建议复核', en: 'Stale (>1y)', cls: 'border border-red-200 bg-red-50 text-red-700' }
                          : packFresh.status === 'aging'
                            ? { zh: '半年以上 · 建议核验', en: 'Aging (>6m)', cls: 'border border-amber-200 bg-amber-50 text-amber-800' }
                            : { zh: '基准有效', en: 'Current', cls: 'border border-zinc-200 bg-zinc-50 text-zinc-600' }
                    return (
                      <div
                        key={meta.kind}
                        className={`flex flex-col justify-between rounded-lg border p-4 ${
                          isCustom
                            ? 'border-zinc-900 bg-zinc-50/70'
                            : 'border-zinc-200 bg-white'
                        }`}
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-[11px] font-medium text-zinc-500">
                              {meta.filename} · v{packFresh.version} · {packFresh.updatedAt}
                            </span>
                            <div className="flex items-center gap-1">
                              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusTag.cls}`}>
                                {locale === 'zh' ? statusTag.zh : statusTag.en}
                              </span>
                              <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                                {getPackCountLabel(meta.kind)}
                              </span>
                            </div>
                          </div>
                          <h3 className="mt-1.5 text-xs font-semibold text-zinc-950">
                            {locale === 'zh' ? meta.titleZh : meta.titleEn}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-zinc-500">
                            {locale === 'zh' ? meta.descZh : meta.descEn}
                          </p>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-3">
                          <button
                            type="button"
                            onClick={() => handleExportRulePack(meta.kind, meta.filename)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            <Download className="h-3.5 w-3.5 text-zinc-400" />
                            {locale === 'zh' ? '导出 JSON' : 'Export JSON'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUploadKind(meta.kind)
                              ruleFileRef.current?.click()
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 hover:bg-zinc-100"
                          >
                            <Upload className="h-3.5 w-3.5 text-zinc-500" />
                            {locale === 'zh' ? '校验并热加载' : 'Validate & Load'}
                          </button>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={() => onResetRuleOverride(meta.kind)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {locale === 'zh' ? '还原默认' : 'Reset'}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>

              {overrideCount > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onResetRuleOverride()
                      setRuleStatus({
                        type: 'ok',
                        title:
                          locale === 'zh'
                            ? '已全部还原为官方默认开源规则包。'
                            : 'All rule packs restored to official defaults.',
                      })
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {locale === 'zh' ? '全部还原官方默认' : 'Reset All to Defaults'}
                  </button>
                </div>
              )}

              {/* Zero-Server Team Rule Share & Full Local Workspace Backup */}
              <div className="grid grid-cols-1 gap-3 border-t border-zinc-200 pt-4 md:grid-cols-2">
                {/* Team Share via URL #Hash */}
                <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
                      <Link2 className="h-4 w-4 text-zinc-500" />
                      {locale === 'zh' ? '零服务器团队规则分享链接' : 'Zero-Server Team Share Link'}
                    </h3>
                    <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                      URL #Hash · Gzip
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                    {locale === 'zh'
                      ? '将公司协议价/港口基准压缩编码进 URL #Hash（不经服务器上传），发送给财务或采购同事后点击即可校验导入。'
                      : 'Gzip-encodes your team rule pack into a local URL #hash (never sent to any server). Teammates validate & import in 1 click.'}
                  </p>

                  <div className="mt-2.5 space-y-2">
                    <input
                      type="text"
                      value={teamNote}
                      onChange={(e) => setTeamNote(e.target.value)}
                      placeholder={
                        locale === 'zh'
                          ? '可选备注（如：2026 美西美森合约价与华东港口基准）'
                          : 'Optional note (e.g. 2026 APAC Port Benchmarks)'
                      }
                      className="w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                    />

                    {overrideCount === 0 && (
                      <div className="flex items-center gap-2 text-[11px] text-zinc-600">
                        <span className="shrink-0">
                          {locale === 'zh' ? '选择分享规则包：' : 'Pack to share:'}
                        </span>
                        <select
                          value={shareFallbackKind}
                          onChange={(e) => setShareFallbackKind(e.target.value as RulePackKind)}
                          className="flex-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs font-medium text-zinc-800"
                        >
                          {RULE_PACK_META.map((m) => (
                            <option key={m.kind} value={m.kind}>
                              {locale === 'zh' ? m.titleZh : m.titleEn}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleGenerateShareLink()}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                    >
                      {shareCopied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                      {shareCopied
                        ? locale === 'zh'
                          ? '已生成并复制分享链接'
                          : 'Share Link Copied'
                        : overrideCount > 0
                          ? locale === 'zh'
                            ? `生成当前 ${overrideCount} 项自定义规则分享链接`
                            : `Generate Share Link (${overrideCount} custom pack(s))`
                          : locale === 'zh'
                            ? '生成并复制团队规则分享链接'
                            : 'Generate & Copy Team Share Link'}
                    </button>

                    {generatedShareUrl && (
                      <div className="space-y-1">
                        <input
                          type="text"
                          readOnly
                          value={generatedShareUrl}
                          onFocus={(e) => e.target.select()}
                          className="w-full rounded border border-zinc-200 bg-white px-2 py-1 font-mono text-[10px] text-zinc-600"
                        />
                        <p className="text-[10px] text-zinc-500">
                          {locale === 'zh'
                            ? `链接体积约 ${(generatedShareUrl.length / 1024).toFixed(1)} KB · 仅存浏览器地址栏 Hash，零服务器经手。`
                            : `Link size ~${(generatedShareUrl.length / 1024).toFixed(1)} KB · Fragment-only (never sent to HTTP servers).`}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Full Local Workspace Snapshot Backup & AES-256-GCM Encrypted Vault */}
                <div className="flex flex-col justify-between rounded-lg border border-zinc-200 bg-zinc-50/80 p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
                        <HardDriveDownload className="h-4 w-4 text-zinc-500" />
                        {locale === 'zh'
                          ? '全量备份 / AES-256 加密保险箱'
                          : 'Workspace Backup & Encrypted .flvault'}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                        <Lock className="h-2.5 w-2.5" />
                        AES-256-GCM
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                      {locale === 'zh'
                        ? '留空口令导出明文 JSON；填写 ≥6 位口令即可使用浏览器原生 Web Crypto PBKDF2+AES-256-GCM 导出加密 .flvault 文件，安全外发或网盘归档。'
                        : 'Leave passphrase empty for plaintext JSON, or enter ≥6 chars to export/decrypt an authenticated AES-256-GCM .flvault archive locally.'}
                    </p>
                    <label className="mt-2 flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5">
                      <KeyRound className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <input
                        type="password"
                        value={vaultPassphrase}
                        onChange={(e) => setVaultPassphrase(e.target.value)}
                        placeholder={
                          locale === 'zh'
                            ? '可选加密/解密口令（≥6位，导出 .flvault）'
                            : 'Optional passphrase (≥6 chars for .flvault)'
                        }
                        className="w-full bg-transparent text-xs text-zinc-900 outline-none placeholder:text-zinc-400"
                      />
                    </label>
                    {backupStatus && (
                      <p className="mt-2 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-zinc-800">
                        {backupStatus}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input
                      ref={backupFileRef}
                      type="file"
                      accept=".json,.flvault"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) void handleRestoreFullBackup(f)
                        e.target.value = ''
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => void handleExportFullBackup()}
                      className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-100"
                    >
                      {vaultPassphrase.trim() ? (
                        <Lock className="h-3.5 w-3.5 text-zinc-700" />
                      ) : (
                        <Download className="h-3.5 w-3.5 text-zinc-500" />
                      )}
                      {vaultPassphrase.trim()
                        ? locale === 'zh'
                          ? '导出加密 .flvault'
                          : 'Export .flvault'
                        : locale === 'zh'
                          ? '导出明文 JSON'
                          : 'Export JSON'}
                    </button>
                    <button
                      type="button"
                      onClick={() => backupFileRef.current?.click()}
                      className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {locale === 'zh' ? '恢复 JSON / .flvault' : 'Restore JSON / .flvault'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Offline SHA-256 Audit Evidence Verifier */}
              <div className="rounded-lg border border-zinc-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
                    <SearchCheck className="h-4 w-4 text-zinc-500" />
                    {locale === 'zh'
                      ? '离线 SHA-256 存证核验器（验真打印版 A4 核减函 / CFO 报告）'
                      : 'Offline SHA-256 Evidence Verifier (Verify Printed A4 Claim & CFO Letters)'}
                  </h3>
                  <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                    FIPS 180-4 · 100% Local
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {locale === 'zh'
                    ? '输入纸质或 PDF 版 FreightLint A4 函件页脚印制的 16 位 SHA-256 存证码（如 2F59-E369-36DD-5975），即刻与本机 IndexedDB 台账比对验真，防止二次篡改。'
                    : 'Paste the 16-char SHA-256 footer code from any printed FreightLint A4 letter to verify integrity against local IndexedDB ledger records offline.'}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={verifyCodeInput}
                    onChange={(e) => setVerifyCodeInput(e.target.value)}
                    placeholder="SHA-256: XXXX-XXXX-XXXX-XXXX"
                    className="min-w-[240px] flex-1 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 font-mono text-xs uppercase text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleVerifyEvidenceStamp()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {locale === 'zh' ? '离线验真存证' : 'Verify Stamp'}
                  </button>
                </div>

                {verifyResult && (
                  <div
                    className={`mt-2.5 rounded-md border px-3 py-2 text-xs ${
                      !verifyResult.validFormat
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : verifyResult.matched
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    {!verifyResult.validFormat ? (
                      <span>
                        {locale === 'zh'
                          ? '请输入有效的 16 位十六进制 SHA-256 存证码（格式如 2F59-E369-36DD-5975）。'
                          : 'Enter a valid 16-hex-character SHA-256 evidence code (e.g. 2F59-E369-36DD-5975).'}
                      </span>
                    ) : verifyResult.matched && verifyResult.match ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          {locale === 'zh'
                            ? `✓ 存证验真通过 [${verifyResult.normalizedCode}] — 匹配单号：${verifyResult.match.shipmentRef} (${verifyResult.match.forwarderName})`
                            : `✓ VERIFIED [${verifyResult.normalizedCode}] — Matched: ${verifyResult.match.shipmentRef} (${verifyResult.match.forwarderName})`}
                        </span>
                        <span className="num-tabular font-mono text-[11px]">
                          {locale === 'zh' ? '总额 ' : 'Billed '}
                          {formatMoney(
                            verifyResult.match.totalBilledMinor,
                            verifyResult.match.settlementCurrency,
                          )}{' '}
                          / {locale === 'zh' ? '核减 ' : 'Disputed '}
                          {formatMoney(
                            verifyResult.match.totalHardDisputedMinor,
                            verifyResult.match.settlementCurrency,
                          )}
                        </span>
                      </div>
                    ) : (
                      <span>
                        {locale === 'zh'
                          ? `未在本机 ${verifyResult.checkedRecordCount} 条归档台账中匹配到存证码 [${verifyResult.normalizedCode}]：请确认对应单据已归档且明细未经篡改。`
                          : `No match for [${verifyResult.normalizedCode}] across ${verifyResult.checkedRecordCount} local archived record(s). Confirm the record is archived and unmodified.`}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </>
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
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-700">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                <div>
                  <span className="font-semibold text-zinc-950">
                    {locale === 'zh' ? '纯可选插件 · 零中转服务器：' : '100% Optional · Direct-to-Endpoint:'}
                  </span>{' '}
                  {locale === 'zh'
                    ? '浏览器直连你本机运行的 Ollama 或个人 API Key，不经过任何作者服务器。AI 仅用于将扫描图片/极杂乱邮件提取为结构化费用行，所有审计判责与财务算数仍 100% 由确定性引擎完成。'
                    : 'Your browser calls your local Ollama or personal BYOK endpoint directly (zero author proxy). AI only extracts raw line items; all financial math and audit rules remain 100% deterministic.'}
                </div>
              </div>

              {/* Endpoint Config */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-slate-600">
                    {locale === 'zh' ? '模型服务预设' : 'Provider Preset'}
                  </span>
                  <select
                    value={aiSettings.preset}
                    onChange={(e) => handlePresetSwitch(e.target.value as AiProviderPreset)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                  >
                    {(Object.keys(AI_PROVIDER_PRESETS) as AiProviderPreset[]).map((key) => (
                      <option key={key} value={key}>
                        {locale === 'zh'
                          ? AI_PROVIDER_PRESETS[key].labelZh
                          : AI_PROVIDER_PRESETS[key].labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-slate-600">
                    {locale === 'zh' ? '模型名称 (Model)' : 'Model Name'}
                  </span>
                  <input
                    type="text"
                    value={aiSettings.model}
                    onChange={(e) => setAiSettings({ ...aiSettings, model: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs sm:col-span-2">
                  <span className="font-semibold text-slate-600">
                    {locale === 'zh' ? 'OpenAI 兼容接口地址 (Endpoint URL)' : 'OpenAI-Compatible Endpoint URL'}
                  </span>
                  <input
                    type="url"
                    value={aiSettings.endpointUrl}
                    onChange={(e) => setAiSettings({ ...aiSettings, endpointUrl: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-slate-600">
                    {locale === 'zh' ? 'API Key（本机 Ollama 可留空）' : 'API Key (optional for local Ollama)'}
                  </span>
                  <input
                    type="password"
                    value={aiSettings.apiKey}
                    placeholder="sk-..."
                    onChange={(e) => setAiSettings({ ...aiSettings, apiKey: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </label>

                <div className="flex items-end justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={aiSettings.rememberKeyLocally}
                      onChange={(e) =>
                        setAiSettings({ ...aiSettings, rememberKeyLocally: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-600"
                    />
                    <span>
                      {locale === 'zh' ? '本机记住 Key' : 'Remember key locally'}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={handleSaveAiSettings}
                    className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    {settingsSaved
                      ? locale === 'zh'
                        ? '已保存设置'
                        : 'Saved'
                      : locale === 'zh'
                        ? '保存接口设置'
                        : 'Save Settings'}
                  </button>
                </div>
              </div>

              {/* Scanned Image or Messy Text Input */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    {locale === 'zh' ? '方式 A：上传扫描账单截图 / 拍照 (.png/.jpg)' : 'Option A: Upload Scanned Bill Image'}
                  </span>
                  <input
                    ref={imgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) handleImagePick(f)
                      e.target.value = ''
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => imgInputRef.current?.click()}
                    className="flex h-28 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-zinc-300 bg-zinc-50 text-xs text-zinc-600 hover:border-zinc-500 hover:bg-zinc-100/70"
                  >
                    <ImagePlus className="h-6 w-6 text-slate-400" />
                    <span className="mt-1.5 font-semibold">
                      {imageName
                        ? `${imageName} (${locale === 'zh' ? '点击更换' : 'change'})`
                        : locale === 'zh'
                          ? '点击选择对账单截图'
                          : 'Click to pick invoice image'}
                    </span>
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    {locale === 'zh' ? '方式 B：粘贴极度杂乱的多语种邮件正文' : 'Option B: Paste Messy Multilingual Email'}
                  </span>
                  <textarea
                    rows={4}
                    value={messyText}
                    onChange={(e) => setMessyText(e.target.value)}
                    placeholder={
                      locale === 'zh'
                        ? '粘贴常规正则难以切分的复杂邮件或 OCR 脏文本...'
                        : 'Paste unstructured forwarder email text...'
                    }
                    className="h-28 w-full rounded-xl border border-slate-300 p-2.5 text-xs focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  disabled={extracting || (!messyText.trim() && !imageDataUrl)}
                  onClick={() => void handleRunAiExtract()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Cpu className="h-3.5 w-3.5 text-zinc-300" />
                  {extracting
                    ? locale === 'zh'
                      ? '正在直连模型提取...'
                      : 'Extracting...'
                    : locale === 'zh'
                      ? '直连提取结构化费用行'
                      : 'Extract Line Items'}
                </button>
              </div>

              {aiError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{aiError}</span>
                </div>
              )}

              {aiDrafts.length > 0 && (
                <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-zinc-900">
                    <span>
                      {locale === 'zh'
                        ? `提取完成（${aiDrafts.length} 条费用，请复核后导入确定性审计引擎）：`
                        : `Extracted ${aiDrafts.length} line(s) — verify before importing:`}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onApplyAiDrafts(aiDrafts, 'append')}
                        className="cursor-pointer rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-100"
                      >
                        {locale === 'zh' ? '追加到账单' : 'Append'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onApplyAiDrafts(aiDrafts, 'replace')}
                        className="cursor-pointer rounded-md bg-zinc-950 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                      >
                        {locale === 'zh' ? '替换当前账单' : 'Replace Bill'}
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-teal-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-1.5">Charge</th>
                          <th className="px-2 py-1.5">CCY</th>
                          <th className="px-2 py-1.5 text-right">Rate</th>
                          <th className="px-2 py-1.5 text-right">Qty</th>
                          <th className="px-2 py-1.5">Unit</th>
                          <th className="px-2 py-1.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {aiDrafts.map((d) => {
                          const entry = d.canonicalId ? taxonomyById.get(d.canonicalId) : undefined
                          return (
                            <tr key={d.id}>
                              <td className="px-3 py-1.5 font-medium text-slate-900">
                                {d.rawName}{' '}
                                {entry && (
                                  <span className="rounded bg-teal-100 px-1 text-[10px] text-teal-800">
                                    {locale === 'zh' ? entry.nameZh : entry.nameEn}
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-1.5">{d.currency}</td>
                              <td className="num-tabular px-2 py-1.5 text-right">{d.unitPrice}</td>
                              <td className="num-tabular px-2 py-1.5 text-right">{d.quantity}</td>
                              <td className="px-2 py-1.5">{UNIT_LABELS[locale][d.unit]}</td>
                              <td className="num-tabular px-2 py-1.5 text-right font-semibold">
                                {formatMoney(toMinor(d.billedAmount, d.currency), d.currency)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
