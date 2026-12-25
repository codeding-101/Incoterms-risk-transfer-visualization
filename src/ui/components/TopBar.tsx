import {
  ArrowLeftRight,
  BookmarkCheck,
  Check,
  Clock,
  Database,
  FileOutput,
  Languages,
  Layers,
  Scale,
  Settings2,
  ShieldCheck,
} from 'lucide-react'
import { UI_TEXT, type Locale } from '../i18n'

export type WorkspaceView = 'audit' | 'soa' | 'compare' | 'dd' | 'ledger'

interface TopBarProps {
  locale: Locale
  activeView: WorkspaceView
  ledgerCount: number
  customRuleCount: number
  justSaved: boolean
  onSwitchView: (view: WorkspaceView) => void
  onSaveToLedger: () => void
  onOpenDisputeExport: () => void
  onOpenExtensions: () => void
  onToggleLocale: () => void
}

export function TopBar({
  locale,
  activeView,
  ledgerCount,
  customRuleCount,
  justSaved,
  onSwitchView,
  onSaveToLedger,
  onOpenDisputeExport,
  onOpenExtensions,
  onToggleLocale,
}: TopBarProps) {
  const t = UI_TEXT[locale]

  return (
    <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white shadow-xs">
            <Scale className="h-4 w-4 text-teal-400" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-slate-900">
                {t.appName}
              </span>
              <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                v1.8
              </span>
            </div>
            <p className="hidden text-[11px] text-slate-500 2xl:block">{t.appTagline}</p>
          </div>
        </div>

        {/* 5-Module Workspace Switcher */}
        <nav
          className="flex flex-wrap items-center gap-0.5 rounded-lg bg-slate-100 p-1"
          aria-label="Workspace modules"
        >
          <button
            type="button"
            onClick={() => onSwitchView('audit')}
            className={`cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'audit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {locale === 'zh' ? '单票审计' : 'Single Bill'}
          </button>
          <button
            type="button"
            onClick={() => onSwitchView('soa')}
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'soa'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-teal-600" />
            {locale === 'zh' ? '月结 SOA' : 'SOA Batch'}
          </button>
          <button
            type="button"
            onClick={() => onSwitchView('compare')}
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'compare'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-teal-600" />
            {locale === 'zh' ? '报价 PK' : 'Quote PK'}
          </button>
          <button
            type="button"
            onClick={() => onSwitchView('dd')}
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'dd'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5 text-teal-600" />
            {locale === 'zh' ? 'D&D 核查' : 'D&D'}
          </button>
          <button
            type="button"
            onClick={() => onSwitchView('ledger')}
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
              activeView === 'ledger'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="h-3.5 w-3.5 text-teal-600" />
            {locale === 'zh' ? '台账' : 'Ledger'}
            {ledgerCount > 0 && (
              <span className="num-tabular rounded-full bg-teal-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {ledgerCount}
              </span>
            )}
          </button>
        </nav>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onSaveToLedger}
            className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
              justSaved
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                {locale === 'zh' ? '已存台账' : 'Saved'}
              </>
            ) : (
              <>
                <BookmarkCheck className="h-3.5 w-3.5 text-slate-500" />
                {locale === 'zh' ? '存入台账' : 'Save'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenDisputeExport}
            className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-teal-800"
          >
            <FileOutput className="h-3.5 w-3.5" />
            {locale === 'zh' ? '导出核减单' : 'Dispute Sheet'}
          </button>

          <button
            type="button"
            onClick={onOpenExtensions}
            title={locale === 'zh' ? '规则包热加载与可选 Ollama / BYOK 插件' : 'Rule Packs & Optional Ollama / BYOK'}
            className="relative inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Settings2 className="h-3.5 w-3.5 text-slate-500" />
            <span className="hidden sm:inline">{locale === 'zh' ? '规则/插件' : 'Rules/AI'}</span>
            {customRuleCount > 0 && (
              <span className="h-2 w-2 rounded-full bg-teal-500" aria-label="Custom rules active" />
            )}
          </button>

          <span
            className="hidden items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 2xl:inline-flex"
            title={t.privacyBadge}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            {locale === 'zh' ? '本地零上传' : 'Local-First'}
          </span>

          <button
            type="button"
            onClick={onToggleLocale}
            className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            aria-label="Toggle language"
          >
            <Languages className="h-3.5 w-3.5 text-slate-500" />
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
        </div>
      </div>
    </header>
  )
}
