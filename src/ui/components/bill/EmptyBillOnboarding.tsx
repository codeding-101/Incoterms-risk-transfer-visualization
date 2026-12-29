import { ClipboardPaste, FileSpreadsheet, Plus } from 'lucide-react'
import { UI_TEXT, type Locale } from '../../i18n'

interface EmptyBillOnboardingProps {
  locale: Locale
  onOpenFileModal: () => void
  onOpenPasteModal: () => void
  onAddManualRow: () => void
}

export function EmptyBillOnboarding({
  locale,
  onOpenFileModal,
  onOpenPasteModal,
  onAddManualRow,
}: EmptyBillOnboardingProps) {
  const t = UI_TEXT[locale]

  return (
    <div className="px-5 py-8">
      <div className="mx-auto max-w-2xl">
        <div className="text-center">
          <h3 className="text-sm font-semibold tracking-tight text-zinc-900">
            {locale === 'zh'
              ? '开始本地账单审计（数据不上传服务器）'
              : 'Start Local Freight Bill Audit (Zero Cloud Upload)'}
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            {locale === 'zh'
              ? '任选以下方式导入货代账单，自动执行 R1–R20 规则核查与多币种汇差精算。'
              : 'Import a forwarder debit note using any method below to run R1–R20 checks locally.'}
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <button
            type="button"
            onClick={onOpenFileModal}
            className="group flex cursor-pointer flex-col items-start rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5 text-left transition hover:border-zinc-900 hover:bg-white"
          >
            <div className="flex w-full items-center justify-between">
              <span className="font-mono text-[10px] font-semibold text-zinc-400 group-hover:text-zinc-900">
                01
              </span>
              <FileSpreadsheet className="h-4 w-4 text-zinc-500 group-hover:text-zinc-900" />
            </div>
            <span className="mt-2 text-xs font-semibold text-zinc-900">
              {locale === 'zh' ? '导入 Excel / CSV / PDF' : 'Import Excel / CSV / PDF'}
            </span>
            <span className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              {locale === 'zh'
                ? '自动识别双币列、GBK 编码、抬头单号与红字冲抵。'
                : 'Auto-maps dual-currency sheets, headers & credit lines.'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPasteModal}
            className="group flex cursor-pointer flex-col items-start rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5 text-left transition hover:border-zinc-900 hover:bg-white"
          >
            <div className="flex w-full items-center justify-between">
              <span className="font-mono text-[10px] font-semibold text-zinc-400 group-hover:text-zinc-900">
                02
              </span>
              <ClipboardPaste className="h-4 w-4 text-zinc-500 group-hover:text-zinc-900" />
            </div>
            <span className="mt-2 text-xs font-semibold text-zinc-900">
              {locale === 'zh' ? '粘贴微信 / 邮件费用' : 'Paste Email / Chat Text'}
            </span>
            <span className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              {locale === 'zh'
                ? '支持 Excel 选区复制、全角数字与费率百分比解析。'
                : 'Parses TSV rows, WeChat/email quotes & % surcharges.'}
            </span>
          </button>

          <button
            type="button"
            onClick={onAddManualRow}
            className="group flex cursor-pointer flex-col items-start rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5 text-left transition hover:border-zinc-900 hover:bg-white"
          >
            <div className="flex w-full items-center justify-between">
              <span className="font-mono text-[10px] font-semibold text-zinc-400 group-hover:text-zinc-900">
                03
              </span>
              <Plus className="h-4 w-4 text-zinc-500 group-hover:text-zinc-900" />
            </div>
            <span className="mt-2 text-xs font-semibold text-zinc-900">
              {locale === 'zh' ? '手动录入费用明细' : 'Add Charge Row Manually'}
            </span>
            <span className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              {locale === 'zh'
                ? '69 类国际货运科目联想补全，实时重算与边界护栏。'
                : '69-charge glossary autocomplete with live guardrails.'}
            </span>
          </button>
        </div>

        <p className="mt-4 text-center text-[11px] text-zinc-400">{t.billEmptyHint}</p>
      </div>
    </div>
  )
}
