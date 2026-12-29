import { Scale } from 'lucide-react'
import type { Locale } from '../i18n'

interface WorkspaceFooterProps {
  locale: Locale
  onOpenDisclaimer: () => void
}

export function WorkspaceFooter({ locale, onOpenDisclaimer }: WorkspaceFooterProps) {
  const isZh = locale === 'zh'
  return (
    <footer className="no-print mt-8 border-t border-zinc-200/80 bg-white/80">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-2 px-4 py-3.5 text-[11.5px] leading-relaxed text-zinc-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="flex items-start gap-2">
          <Scale className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
          <span>
            <strong className="font-semibold text-zinc-700">
              {isZh ? '免责声明：' : 'Disclaimer: '}
            </strong>
            {isZh
              ? 'FreightLint 纯本地运行，审计结论、港口基准、D&D 计费及关务/税务拆分仅供内部对账与商务核查参考，不构成法律、财税、报关或海商专业意见；最终结算请以双方签署的合同、协议价目表、提单及官方税单为准。'
              : 'FreightLint runs 100% locally. Audit findings, port benchmarks, D&D calculations, and customs/tax estimates are for operational cost review only and do not constitute legal, tax, customs, or maritime advice; final settlement always follows executed contracts, rate cards, and Bills of Lading.'}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-3 pl-5.5 sm:pl-0">
          <button
            type="button"
            onClick={onOpenDisclaimer}
            className="cursor-pointer whitespace-nowrap font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-2 transition hover:text-zinc-950 hover:decoration-zinc-900"
          >
            {isZh ? '完整免责与隐私条款' : 'Full Disclaimer & Privacy'}
          </button>
          <span className="text-zinc-300">·</span>
          <span className="whitespace-nowrap font-mono text-[11px] text-zinc-400">
            MIT · 100% Local
          </span>
        </div>
      </div>
    </footer>
  )
}
