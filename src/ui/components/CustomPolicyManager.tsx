import { useState } from 'react'
import {
  Check,
  Edit3,
  Link2,
  Plus,
  Power,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import type { CurrencyCode, RulesPack, TransportMode } from '@/rules/types'
import type {
  AuditSeverity,
  CustomPolicyAction,
  CustomPolicyRule,
} from '@/domain/audit/types'
import { encodeRuleShareHash } from '@/storage/shareLink'
import { SEVERITY_LABELS, type Locale } from '../i18n'

const CURRENCIES: CurrencyCode[] = ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY']

const ACTION_LABELS: Record<Locale, Record<CustomPolicyAction, string>> = {
  zh: {
    BLOCK_CHARGE: '禁止收取 (100% 核减)',
    MAX_UNIT_PRICE: '单价封顶 (超标核减)',
    MAX_LINE_TOTAL: '单行总额封顶 (超额核减)',
    REQUIRE_APPROVAL_OVER: '大额审批提醒 (仅风控签批)',
  },
  en: {
    BLOCK_CHARGE: 'Block Charge (100% Dispute)',
    MAX_UNIT_PRICE: 'Cap Unit Price',
    MAX_LINE_TOTAL: 'Cap Line Total',
    REQUIRE_APPROVAL_OVER: 'Require Approval Over',
  },
}

interface CustomPolicyManagerProps {
  locale: Locale
  policies: CustomPolicyRule[]
  activeRulesPack: RulesPack
  onUpsertPolicy: (policy: Omit<CustomPolicyRule, 'id' | 'updatedAt'> & { id?: string }) => void
  onTogglePolicy: (id: string) => void
  onDeletePolicy: (id: string) => void
  onResetDefaults: () => void
}

interface DraftPolicyState {
  id?: string
  name: string
  enabled: boolean
  action: CustomPolicyAction
  severity: AuditSeverity
  canonicalId: string
  keywordPattern: string
  limitAmount: number
  limitCurrency: CurrencyCode
  forwarderPattern: string
  originPortCode: string
  transportMode: '' | TransportMode
  policyNote: string
}

function emptyDraft(): DraftPolicyState {
  return {
    name: '',
    enabled: true,
    action: 'BLOCK_CHARGE',
    severity: 'error',
    canonicalId: '',
    keywordPattern: '',
    limitAmount: 500,
    limitCurrency: 'CNY',
    forwarderPattern: '',
    originPortCode: '',
    transportMode: '',
    policyNote: '',
  }
}

export function CustomPolicyManager({
  locale,
  policies,
  activeRulesPack,
  onUpsertPolicy,
  onTogglePolicy,
  onDeletePolicy,
  onResetDefaults,
}: CustomPolicyManagerProps) {
  const [editing, setEditing] = useState<DraftPolicyState | null>(null)
  const [sharedUrl, setSharedUrl] = useState<string | null>(null)
  const [copiedShare, setCopiedShare] = useState(false)

  const enabledCount = policies.filter((p) => p.enabled).length
  const ports = Object.entries(activeRulesPack.portBenchmarks.ports).filter(
    ([, p]) => p.role !== 'destination',
  )
  const charges = activeRulesPack.taxonomy.charges
  const chargeById = new Map(charges.map((c) => [c.id, c]))

  const startEdit = (policy: CustomPolicyRule) => {
    setEditing({
      id: policy.id,
      name: policy.name,
      enabled: policy.enabled,
      action: policy.action,
      severity: policy.severity,
      canonicalId: policy.canonicalId ?? '',
      keywordPattern: policy.keywordPattern ?? '',
      limitAmount: policy.limitAmount ?? 500,
      limitCurrency: policy.limitCurrency ?? 'CNY',
      forwarderPattern: policy.forwarderPattern ?? '',
      originPortCode: policy.originPortCode ?? '',
      transportMode: policy.transportMode ?? '',
      policyNote: policy.policyNote ?? '',
    })
  }

  const handleSave = () => {
    if (!editing) return
    const needsTarget =
      editing.action === 'BLOCK_CHARGE' || editing.action === 'MAX_UNIT_PRICE'
    if (needsTarget && !editing.canonicalId && !editing.keywordPattern.trim()) {
      return
    }
    const fallbackName =
      editing.canonicalId && chargeById.get(editing.canonicalId)
        ? `${ACTION_LABELS[locale][editing.action]} · ${
            locale === 'zh'
              ? chargeById.get(editing.canonicalId)!.nameZh
              : chargeById.get(editing.canonicalId)!.nameEn
          }`
        : editing.keywordPattern.trim() || ACTION_LABELS[locale][editing.action]

    onUpsertPolicy({
      id: editing.id,
      name: editing.name.trim() || fallbackName,
      enabled: editing.enabled,
      action: editing.action,
      severity: editing.severity,
      canonicalId: editing.canonicalId || undefined,
      keywordPattern: editing.keywordPattern.trim() || undefined,
      limitAmount:
        editing.action === 'BLOCK_CHARGE'
          ? undefined
          : Math.max(0, Number(editing.limitAmount) || 0),
      limitCurrency: editing.action === 'BLOCK_CHARGE' ? undefined : editing.limitCurrency,
      forwarderPattern: editing.forwarderPattern.trim() || undefined,
      originPortCode: editing.originPortCode || undefined,
      transportMode: editing.transportMode || undefined,
      policyNote: editing.policyNote.trim() || undefined,
    })
    setEditing(null)
  }

  const handleSharePolicies = async () => {
    if (policies.length === 0) return
    const hash = await encodeRuleShareHash(
      {},
      locale === 'zh'
        ? `企业自定义审计红线 (${enabledCount}/${policies.length} 条生效)`
        : `Company Audit Policies (${enabledCount}/${policies.length} active)`,
      undefined,
      policies,
    )
    const fullUrl = `${window.location.origin}${window.location.pathname}${hash}`
    setSharedUrl(fullUrl)
    try {
      await navigator.clipboard.writeText(fullUrl)
      setCopiedShare(true)
      setTimeout(() => setCopiedShare(false), 2000)
    } catch {
      // clipboard blocked; user can copy from input
    }
  }

  const needsTargetWarning =
    editing &&
    (editing.action === 'BLOCK_CHARGE' || editing.action === 'MAX_UNIT_PRICE') &&
    !editing.canonicalId &&
    !editing.keywordPattern.trim()

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/80 px-4 py-3">
        <div className="text-xs text-zinc-900">
          <p className="font-semibold">
            {locale === 'zh'
              ? `R14 企业自定义审计红线（已启用 ${enabledCount} / 共 ${policies.length} 条）`
              : `R14 Company Policy Rules (${enabledCount} active / ${policies.length} total)`}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {locale === 'zh'
              ? '可视化配置公司禁收杂费、科目单价封顶、单行限额与大额签批规则，实时作用于「单票审计」与「月结 SOA」。'
              : 'No JSON editing needed: visually configure blocked fees, unit caps, line ceilings, and approval gates across Single Bill & Monthly SOA.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditing(emptyDraft())}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
          >
            <Plus className="h-3.5 w-3.5" />
            {locale === 'zh' ? '新建红线规则' : 'New Policy'}
          </button>

          <button
            type="button"
            disabled={policies.length === 0}
            onClick={() => void handleSharePolicies()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
          >
            {copiedShare ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5 text-zinc-400" />}
            {copiedShare
              ? locale === 'zh'
                ? '已复制红线分享链接'
                : 'Copied Link!'
              : locale === 'zh'
                ? '分享红线给团队'
                : 'Share via Link'}
          </button>

          <button
            type="button"
            onClick={onResetDefaults}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
          >
            <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '还原行业预设' : 'Reset Presets'}
          </button>
        </div>
      </div>

      {sharedUrl && (
        <div className="rounded-lg border border-zinc-200 bg-white p-3 text-xs">
          <p className="font-semibold text-zinc-900">
            {locale === 'zh'
              ? `零服务器企业红线分享链接（约 ${(sharedUrl.length / 1024).toFixed(1)} KB · 纯 URL #Hash 传输）：`
              : `Zero-Server Policy Share Link (~${(sharedUrl.length / 1024).toFixed(1)} KB · fragment-only):`}
          </p>
          <input
            type="text"
            readOnly
            value={sharedUrl}
            onFocus={(e) => e.target.select()}
            className="mt-1.5 w-full rounded border border-zinc-200 bg-zinc-50 px-2 py-1 font-mono text-[10px] text-zinc-700"
          />
        </div>
      )}

      {/* Inline Editor */}
      {editing && (
        <div className="space-y-3 rounded-lg border-2 border-zinc-900 bg-white p-4">
          <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
              <ShieldAlert className="h-4 w-4 text-red-700" />
              {editing.id
                ? locale === 'zh'
                  ? '编辑企业审计红线'
                  : 'Edit Company Policy Rule'
                : locale === 'zh'
                  ? '新建企业审计红线'
                  : 'Create Company Policy Rule'}
            </h3>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-700">
              <input
                type="checkbox"
                checked={editing.enabled}
                onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
              />
              {locale === 'zh' ? '保存后立即启用' : 'Enable immediately'}
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '红线名称' : 'Policy Name'}
              </span>
              <input
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder={
                  locale === 'zh' ? '如：禁收加急费 / DOC 封顶 500' : 'e.g. Cap DOC at CNY 500'
                }
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '规则动作类型' : 'Policy Action'}
              </span>
              <select
                value={editing.action}
                onChange={(e) =>
                  setEditing({ ...editing, action: e.target.value as CustomPolicyAction })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              >
                {(Object.keys(ACTION_LABELS[locale]) as CustomPolicyAction[]).map((act) => (
                  <option key={act} value={act}>
                    {ACTION_LABELS[locale][act]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '告警级别' : 'Severity'}
              </span>
              <select
                value={editing.severity}
                onChange={(e) =>
                  setEditing({ ...editing, severity: e.target.value as AuditSeverity })
                }
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
              >
                {(['error', 'warning', 'advisory'] as AuditSeverity[]).map((sev) => (
                  <option key={sev} value={sev}>
                    {SEVERITY_LABELS[locale][sev]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '命中标准费用科目（可选）' : 'Target Canonical Charge (opt)'}
              </span>
              <select
                value={editing.canonicalId}
                onChange={(e) => setEditing({ ...editing, canonicalId: e.target.value })}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">
                  {locale === 'zh' ? '不限 / 仅按关键词匹配' : 'Any / Keywords only'}
                </option>
                {charges.map((c) => (
                  <option key={c.id} value={c.id}>
                    {locale === 'zh' ? `${c.nameZh} (${c.id})` : `${c.nameEn} (${c.id})`}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '关键词匹配（竖线 | 分隔，可选）' : 'Keywords (pipe | separated)'}
              </span>
              <input
                type="text"
                value={editing.keywordPattern}
                onChange={(e) => setEditing({ ...editing, keywordPattern: e.target.value })}
                placeholder={
                  locale === 'zh' ? '加急|疏通|茶水|VIP' : 'urgent|expedite|facilitation'
                }
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </label>

            {editing.action !== 'BLOCK_CHARGE' && (
              <div className="grid grid-cols-3 gap-1.5">
                <label className="col-span-2 flex flex-col gap-1">
                  <span className="font-medium text-slate-500">
                    {editing.action === 'REQUIRE_APPROVAL_OVER'
                      ? locale === 'zh'
                        ? '触发审批金额'
                        : 'Threshold'
                      : locale === 'zh'
                        ? '封顶金额上限'
                        : 'Cap Amount'}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editing.limitAmount}
                    onChange={(e) =>
                      setEditing({ ...editing, limitAmount: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="num-tabular rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-900"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-slate-500">
                    {locale === 'zh' ? '币种' : 'CCY'}
                  </span>
                  <select
                    value={editing.limitCurrency}
                    onChange={(e) =>
                      setEditing({ ...editing, limitCurrency: e.target.value as CurrencyCode })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs font-semibold text-slate-900"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '限定货代名称（留空=全适用）' : 'Scope: Forwarder (blank=all)'}
              </span>
              <input
                type="text"
                value={editing.forwarderPattern}
                onChange={(e) => setEditing({ ...editing, forwarderPattern: e.target.value })}
                placeholder={locale === 'zh' ? '如：顺丰|某指定货代' : 'e.g. Apex|Pacific'}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800"
              />
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-500">
                  {locale === 'zh' ? '限定港口' : 'Port'}
                </span>
                <select
                  value={editing.originPortCode}
                  onChange={(e) => setEditing({ ...editing, originPortCode: e.target.value })}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                >
                  <option value="">{locale === 'zh' ? '不限港口' : 'Any'}</option>
                  {ports.map(([code, p]) => (
                    <option key={code} value={code}>
                      {locale === 'zh' ? `${p.nameZh} (${code})` : `${p.nameEn} (${code})`}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-medium text-slate-500">
                  {locale === 'zh' ? '限定形态' : 'Mode'}
                </span>
                <select
                  value={editing.transportMode}
                  onChange={(e) =>
                    setEditing({ ...editing, transportMode: e.target.value as '' | TransportMode })
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                >
                  <option value="">{locale === 'zh' ? '不限' : 'Any'}</option>
                  <option value="FCL">FCL</option>
                  <option value="LCL">LCL</option>
                  <option value="AIR">AIR</option>
                  <option value="EXPRESS">EXPRESS</option>
                  <option value="RAIL">RAIL</option>
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-medium text-slate-500">
                {locale === 'zh' ? '内控依据 / 核减话术备注' : 'Internal Policy Clause / Note'}
              </span>
              <input
                type="text"
                value={editing.policyNote}
                onChange={(e) => setEditing({ ...editing, policyNote: e.target.value })}
                placeholder={
                  locale === 'zh'
                    ? '将自动写入异常说明与对外核减单'
                    : 'Cited automatically in audit findings & dispute sheets'
                }
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800"
              />
            </label>
          </div>

          {needsTargetWarning && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800">
              {locale === 'zh'
                ? '「禁止收取」与「单价封顶」规则需至少选择一项标准费用科目或填写关键词，以避免误拦截整张账单。'
                : 'Block and Unit-Cap policies require at least one canonical charge or keyword pattern.'}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {locale === 'zh' ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={Boolean(needsTargetWarning)}
              onClick={handleSave}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {locale === 'zh' ? '保存红线规则' : 'Save Policy'}
            </button>
          </div>
        </div>
      )}

      {/* Policy Cards Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {policies.map((pol) => {
          const targetCharge = pol.canonicalId ? chargeById.get(pol.canonicalId) : undefined
          return (
            <div
              key={pol.id}
              className={`flex flex-col justify-between rounded-lg border p-4 transition ${
                pol.enabled
                  ? 'border-zinc-300 bg-white'
                  : 'border-zinc-200 bg-zinc-50/60 opacity-75'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-zinc-950">{pol.name}</h4>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          pol.severity === 'error'
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : pol.severity === 'warning'
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-zinc-200 bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        {SEVERITY_LABELS[locale][pol.severity]}
                      </span>
                      <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-700">
                        {ACTION_LABELS[locale][pol.action]}
                      </span>
                      {pol.limitAmount !== undefined && pol.action !== 'BLOCK_CHARGE' && (
                        <span className="num-tabular rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-900">
                          {pol.limitCurrency ?? 'CNY'} {pol.limitAmount}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onTogglePolicy(pol.id)}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition ${
                      pol.enabled
                        ? 'bg-zinc-950 text-white hover:bg-zinc-800'
                        : 'border border-zinc-300 bg-white text-zinc-500 hover:bg-zinc-100'
                    }`}
                  >
                    <Power className="h-3 w-3" />
                    {pol.enabled
                      ? locale === 'zh'
                        ? '已启用'
                        : 'Active'
                      : locale === 'zh'
                        ? '已停用'
                        : 'Off'}
                  </button>
                </div>

                <div className="mt-2.5 space-y-1 text-[11px] text-slate-600">
                  {targetCharge && (
                    <p>
                      <span className="font-semibold text-slate-500">
                        {locale === 'zh' ? '科目：' : 'Charge: '}
                      </span>
                      {locale === 'zh' ? targetCharge.nameZh : targetCharge.nameEn} (
                      <span className="font-mono">{targetCharge.id}</span>)
                    </p>
                  )}
                  {pol.keywordPattern && (
                    <p className="truncate">
                      <span className="font-semibold text-slate-500">
                        {locale === 'zh' ? '关键词：' : 'Keywords: '}
                      </span>
                      <span className="font-mono text-slate-700">{pol.keywordPattern}</span>
                    </p>
                  )}
                  {(pol.forwarderPattern || pol.originPortCode || pol.transportMode) && (
                    <p className="text-[10px] text-slate-500">
                      {locale === 'zh' ? '适用范围：' : 'Scope: '}
                      {[
                        pol.transportMode || null,
                        pol.originPortCode || null,
                        pol.forwarderPattern ? `${locale === 'zh' ? '货代含' : 'Fwd'} "${pol.forwarderPattern}"` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  {pol.policyNote && (
                    <p className="rounded bg-white/80 px-2 py-1 text-[10px] text-slate-500">
                      {pol.policyNote}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-200/70 pt-2.5">
                <button
                  type="button"
                  onClick={() => startEdit(pol)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3 w-3" />
                  {locale === 'zh' ? '编辑' : 'Edit'}
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePolicy(pol.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3 w-3" />
                  {locale === 'zh' ? '删除' : 'Delete'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
