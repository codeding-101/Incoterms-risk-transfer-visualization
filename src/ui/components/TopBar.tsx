import {
  ArrowLeftRight,
  BookmarkCheck,
  Check,
  Clock,
  Database,
  FileOutput,
  HelpCircle,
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
  onOpenReference?: () => void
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
  onOpenReference,
  onToggleLocale,
}: TopBarProps) {
  const t = UI_TEXT[locale]

  const navItemClass = (active: boolean) =>
    `inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] font-medium transition ${
      active
        ? 'bg-white font-semibold text-zinc-950 shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-zinc-200/90'
        : 'text-zinc-600 hover:text-zinc-950'
    }`

  return (
    <header className="no-print sticky top-0 z-30 border-b border-zinc-200/90 bg-white/95 shadow-[0_1px_2px_rgba(15,23,42,0.03)] backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5 px-4 py-2 sm:px-6">
        {/* Brand */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-7.5 w-7.5 items-center justify-center rounded-md bg-zinc-950 text-white">
            <Scale className="h-4 w-4" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold tracking-tight text-zinc-950">
              {t.appName}
            </span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-500">v5.2</span>
          </div>
        </div>

        {/* 5-Module Workspace Switcher */}
        <nav
          className="flex flex-wrap items-center gap-0.5 rounded-lg bg-zinc-100/90 p-0.5"
          aria-label="Workspace modules"
        >
          <button
            type="button"
            title="Alt+1"
            onClick={() => onSwitchView('audit')}
            className={navItemClass(activeView === 'audit')}
          >
            {locale === 'zh' ? '单票审计' : 'Single Bill'}
          </button>
          <button
            type="button"
            title="Alt+2"
            onClick={() => onSwitchView('soa')}
            className={navItemClass(activeView === 'soa')}
          >
            <Layers className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '月结 SOA' : 'SOA Batch'}
          </button>
          <button
            type="button"
            title="Alt+3"
            onClick={() => onSwitchView('compare')}
            className={navItemClass(activeView === 'compare')}
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '报价对比' : 'Quote Compare'}
          </button>
          <button
            type="button"
            title="Alt+4"
            onClick={() => onSwitchView('dd')}
            className={navItemClass(activeView === 'dd')}
          >
            <Clock className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? 'D&D 核查' : 'D&D'}
          </button>
          <button
            type="button"
            title="Alt+5"
            onClick={() => onSwitchView('ledger')}
            className={navItemClass(activeView === 'ledger')}
          >
            <Database className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? '台账' : 'Ledger'}
            {ledgerCount > 0 && (
              <span
                className={`num-tabular rounded px-1.5 py-0.2 font-mono text-[11px] font-semibold ${
                  activeView === 'ledger'
                    ? 'bg-zinc-900 text-white'
                    : 'bg-zinc-200/90 text-zinc-700'
                }`}
              >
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
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition ${
              justSaved
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
            }`}
          >
            {justSaved ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                {locale === 'zh' ? '已存台账' : 'Saved'}
              </>
            ) : (
              <>
                <BookmarkCheck className="h-3.5 w-3.5 text-zinc-500" />
                {locale === 'zh' ? '存入台账' : 'Save'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenDisputeExport}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md bg-zinc-950 px-3 text-xs font-medium text-white transition hover:bg-zinc-800"
          >
            <FileOutput className="h-3.5 w-3.5" />
            {locale === 'zh' ? '导出核减单' : 'Dispute Sheet'}
          </button>

          <button
            type="button"
            onClick={onOpenExtensions}
            title={locale === 'zh' ? '规则包、协议库、企业红线与本地 AI 扩展' : 'Rules, Rate Cards, Policies & Local AI'}
            className="relative inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50"
          >
            <Settings2 className="h-3.5 w-3.5 text-zinc-500" />
            <span className="hidden sm:inline">{locale === 'zh' ? '规则与配置' : 'Rules'}</span>
            {customRuleCount > 0 && (
              <span
                className="num-tabular rounded bg-zinc-200 px-1.5 font-mono text-[11px] font-semibold text-zinc-700"
                aria-label="Custom rules active"
              >
                {customRuleCount}
              </span>
            )}
          </button>

          <span
            className="hidden h-8 items-center gap-1 whitespace-nowrap rounded-md border border-zinc-200 bg-zinc-50 px-2.5 text-xs font-medium text-zinc-600 2xl:inline-flex"
            title={t.privacyBadge}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
            {locale === 'zh' ? '本地离线' : 'Local-Only'}
          </span>

          {onOpenReference && (
            <button
              type="button"
              onClick={onOpenReference}
              title={locale === 'zh' ? '专业审计手册与快捷键 (?)' : 'Audit Reference & Shortcuts (?)'}
              aria-label={locale === 'zh' ? '打开审计手册' : 'Open Audit Reference'}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-500 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleLocale}
            className="inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900"
            aria-label="Toggle language"
          >
            <Languages className="h-3.5 w-3.5 text-zinc-400" />
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
        </div>
      </div>
    </header>
  )
}
