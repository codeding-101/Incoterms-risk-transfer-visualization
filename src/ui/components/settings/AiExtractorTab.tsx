import { useMemo, useRef, useState } from 'react'
import { AlertCircle, Cpu, ImagePlus, ShieldCheck } from 'lucide-react'
import type { RulesPack } from '@/rules'
import type { ShipmentContext } from '@/domain/audit/types'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import { extractChargesWithAi } from '@/importers/aiExtractor'
import type { ParsedChargeDraft } from '@/importers/textParser'
import {
  AI_PROVIDER_PRESETS,
  loadAiSettings,
  saveAiSettings,
  type AiExtractorSettings,
  type AiProviderPreset,
} from '@/storage/aiSettings'
import { UNIT_LABELS, type Locale } from '../../i18n'

interface AiExtractorTabProps {
  locale: Locale
  activeRulesPack: RulesPack
  shipment: ShipmentContext
  onApplyAiDrafts: (drafts: ParsedChargeDraft[], mode: 'replace' | 'append') => void
}

export function AiExtractorTab({
  locale,
  activeRulesPack,
  shipment,
  onApplyAiDrafts,
}: AiExtractorTabProps) {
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

  const handlePresetSwitch = (preset: AiProviderPreset) => {
    const meta = AI_PROVIDER_PRESETS[preset]
    setAiSettings({
      ...aiSettings,
      preset,
      endpointUrl: meta.endpointUrl,
      model: meta.defaultModel,
    })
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

  return (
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
            <span>{locale === 'zh' ? '本机记住 Key' : 'Remember key locally'}</span>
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
  )
}
