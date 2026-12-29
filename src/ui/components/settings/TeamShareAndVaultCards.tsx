import { useRef, useState } from 'react'
import { Check, Download, HardDriveDownload, KeyRound, Link2, Lock, Upload } from 'lucide-react'
import type { RulesPack } from '@/rules'
import type { RulePackKind } from '@/rules/rulePackValidator'
import type { AuditRuleConfig } from '@/domain/audit/ruleConfig'
import type { CustomPolicyRule } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import { isEncryptedVaultJson } from '@/domain/primitives/encryptedVault'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import { encodeRuleShareHash } from '@/storage/shareLink'
import {
  buildWorkspaceBackup,
  exportEncryptedWorkspaceVault,
  restoreWorkspaceBackupOrVault,
  type WorkspaceRestoreSummary,
} from '@/storage/workspaceBackup'
import type { Locale } from '../../i18n'

interface RulePackOption {
  kind: RulePackKind
  titleZh: string
  titleEn: string
}

interface TeamShareAndVaultCardsProps {
  locale: Locale
  activeRulesPack: RulesPack
  customOverrides: Partial<RulesPack>
  contractRateCards: ContractRateCard[]
  customPolicies: CustomPolicyRule[]
  ruleConfig: AuditRuleConfig
  rulePackOptions: RulePackOption[]
  onRestoreWorkspace?: (summary: WorkspaceRestoreSummary) => void
}

export function TeamShareAndVaultCards({
  locale,
  activeRulesPack,
  customOverrides,
  contractRateCards,
  customPolicies,
  ruleConfig,
  rulePackOptions,
  onRestoreWorkspace,
}: TeamShareAndVaultCardsProps) {
  const backupFileRef = useRef<HTMLInputElement>(null)
  const [teamNote, setTeamNote] = useState('')
  const [shareFallbackKind, setShareFallbackKind] = useState<RulePackKind>('portBenchmarks')
  const [generatedShareUrl, setGeneratedShareUrl] = useState<string | null>(null)
  const [shareCopied, setShareCopied] = useState(false)
  const [backupStatus, setBackupStatus] = useState<string | null>(null)
  const [vaultPassphrase, setVaultPassphrase] = useState('')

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

  return (
    <div className="grid grid-cols-1 gap-3 border-t border-zinc-200 pt-4 md:grid-cols-2">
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
                {rulePackOptions.map((m) => (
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
  )
}
