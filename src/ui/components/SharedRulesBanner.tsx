import type { DecodedRuleShareResult } from '@/storage/shareLink'
import type { Locale } from '../i18n'

interface SharedRulesBannerProps {
  locale: Locale
  pendingSharedRules: DecodedRuleShareResult
  onApply: () => void
  onDismiss: () => void
}

export function SharedRulesBanner({
  locale,
  pendingSharedRules,
  onApply,
  onDismiss,
}: SharedRulesBannerProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
        pendingSharedRules.valid
          ? 'border-zinc-300 bg-white text-zinc-900'
          : 'border-red-300 bg-red-50 text-red-900'
      }`}
    >
      <div>
        <p className="font-semibold">
          {pendingSharedRules.valid
            ? locale === 'zh'
              ? `收到零服务器团队分享配置（${[
                  pendingSharedRules.includedKinds.length > 0
                    ? `${pendingSharedRules.includedKinds.length} 项规则包`
                    : null,
                  pendingSharedRules.validRateCards.length > 0
                    ? `${pendingSharedRules.validRateCards.length} 套协议价目表`
                    : null,
                  pendingSharedRules.validCustomPolicies.length > 0
                    ? `${pendingSharedRules.validCustomPolicies.length} 条企业红线`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' + ')}，已通过严格校验）`
              : `Received validated Team Share (${pendingSharedRules.includedKinds.length} rule pack(s), ${pendingSharedRules.validRateCards.length} rate card(s), ${pendingSharedRules.validCustomPolicies.length} policy rule(s))`
            : locale === 'zh'
              ? '团队分享链接校验失败，已安全拦截（未修改本地规则）'
              : 'Shared rule link failed validation and was safely blocked'}
        </p>
        {pendingSharedRules.valid ? (
          <p className="mt-0.5 text-zinc-600">
            {pendingSharedRules.bundle?.teamNote
              ? `${locale === 'zh' ? '团队备注' : 'Note'}：${pendingSharedRules.bundle.teamNote} · `
              : ''}
            {pendingSharedRules.includedKinds.length > 0
              ? `${locale === 'zh' ? '规则：' : 'Rules: '}${pendingSharedRules.includedKinds.join(', ')}`
              : ''}
            {pendingSharedRules.validRateCards.length > 0
              ? `${pendingSharedRules.includedKinds.length > 0 ? ' · ' : ''}${locale === 'zh' ? '协议库：' : 'Rate Cards: '}${pendingSharedRules.validRateCards.map((c) => c.name).slice(0, 2).join(' / ')}`
              : ''}
            {pendingSharedRules.validCustomPolicies.length > 0
              ? `${pendingSharedRules.includedKinds.length > 0 || pendingSharedRules.validRateCards.length > 0 ? ' · ' : ''}${locale === 'zh' ? '红线：' : 'Policies: '}${pendingSharedRules.validCustomPolicies.map((p) => p.name).slice(0, 2).join(' / ')}`
              : ''}
            {pendingSharedRules.bundle?.sharedAt ? ` (${pendingSharedRules.bundle.sharedAt})` : ''}
          </p>
        ) : (
          <p className="mt-0.5 text-red-700">
            {pendingSharedRules.issues[0]
              ? locale === 'zh'
                ? pendingSharedRules.issues[0].messageZh
                : pendingSharedRules.issues[0].messageEn
              : ''}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        {pendingSharedRules.valid && (
          <button
            type="button"
            onClick={onApply}
            className="cursor-pointer rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
          >
            {locale === 'zh' ? '应用到我的工作台' : 'Apply to Workspace'}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="cursor-pointer rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
        >
          {locale === 'zh' ? '忽略' : 'Dismiss'}
        </button>
      </div>
    </div>
  )
}
