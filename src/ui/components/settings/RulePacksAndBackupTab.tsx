import { useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Download, RotateCcw, Upload } from 'lucide-react'
import type { RulesPack } from '@/rules'
import {
  validateRulePackJson,
  type RulePackKind,
  type RuleValidationIssue,
} from '@/rules/rulePackValidator'
import type { AuditRuleConfig } from '@/domain/audit/ruleConfig'
import type { CustomPolicyRule } from '@/domain/audit/types'
import type { ContractRateCard } from '@/domain/contracts/rateCardMatcher'
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
import { triggerLocalDownload } from '@/importers/sampleFiles'
import type { WorkspaceRestoreSummary } from '@/storage/workspaceBackup'
import type { Locale } from '../../i18n'
import { OfflineEvidenceVerifierCard } from './OfflineEvidenceVerifierCard'
import { TeamShareAndVaultCards } from './TeamShareAndVaultCards'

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

interface RulePacksAndBackupTabProps {
  locale: Locale
  activeRulesPack: RulesPack
  customOverrides: Partial<RulesPack>
  contractRateCards: ContractRateCard[]
  customPolicies: CustomPolicyRule[]
  ruleConfig: AuditRuleConfig
  onApplyRuleOverride: (kind: RulePackKind, data: RulesPack[RulePackKind]) => void
  onResetRuleOverride: (kind?: RulePackKind) => void
  onRestoreWorkspace?: (summary: WorkspaceRestoreSummary) => void
}

export function RulePacksAndBackupTab({
  locale,
  activeRulesPack,
  customOverrides,
  contractRateCards,
  customPolicies,
  ruleConfig,
  onApplyRuleOverride,
  onResetRuleOverride,
  onRestoreWorkspace,
}: RulePacksAndBackupTabProps) {
  const ruleFileRef = useRef<HTMLInputElement>(null)
  const [uploadKind, setUploadKind] = useState<RulePackKind>('portBenchmarks')
  const [ruleStatus, setRuleStatus] = useState<{
    type: 'ok' | 'err'
    title: string
    issues?: RuleValidationIssue[]
  } | null>(null)

  const overrideCount = Object.keys(customOverrides).length
  const freshness = evaluateRulesPackFreshness(activeRulesPack, customOverrides)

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

  return (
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
        {RULE_PACK_META.map((meta) => {
          const isCustom = Boolean(customOverrides[meta.kind])
          const packFresh = freshness.packs[meta.kind]
          const statusTag =
            packFresh.status === 'custom'
              ? { zh: '本地覆盖', en: 'Custom', cls: 'bg-zinc-950 text-white' }
              : packFresh.status === 'stale'
                ? {
                    zh: '已超一年 · 建议复核',
                    en: 'Stale (>1y)',
                    cls: 'border border-red-200 bg-red-50 text-red-700',
                  }
                : packFresh.status === 'aging'
                  ? {
                      zh: '半年以上 · 建议核验',
                      en: 'Aging (>6m)',
                      cls: 'border border-amber-200 bg-amber-50 text-amber-800',
                    }
                  : {
                      zh: '基准有效',
                      en: 'Current',
                      cls: 'border border-zinc-200 bg-zinc-50 text-zinc-600',
                    }

          return (
            <div
              key={meta.kind}
              className={`flex flex-col justify-between rounded-lg border p-4 ${
                isCustom ? 'border-zinc-900 bg-zinc-50/70' : 'border-zinc-200 bg-white'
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
        })}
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

      <TeamShareAndVaultCards
        locale={locale}
        activeRulesPack={activeRulesPack}
        customOverrides={customOverrides}
        contractRateCards={contractRateCards}
        customPolicies={customPolicies}
        ruleConfig={ruleConfig}
        rulePackOptions={RULE_PACK_META}
        onRestoreWorkspace={onRestoreWorkspace}
      />

      <OfflineEvidenceVerifierCard
        locale={locale}
        activeRulesPack={activeRulesPack}
        customPolicies={customPolicies}
      />
    </>
  )
}
