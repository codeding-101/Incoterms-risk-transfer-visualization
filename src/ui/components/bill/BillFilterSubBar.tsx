import { Filter, Search, ShieldAlert, X } from 'lucide-react'
import type { Locale } from '../../i18n'

interface BillFilterSubBarProps {
  locale: Locale
  totalCount: number
  flaggedCount: number
  guardrailAlertCount: number
  onlyFlagged: boolean
  searchQuery: string
  onToggleOnlyFlagged: () => void
  onChangeSearchQuery: (q: string) => void
}

export function BillFilterSubBar({
  locale,
  totalCount,
  flaggedCount,
  guardrailAlertCount,
  onlyFlagged,
  searchQuery,
  onToggleOnlyFlagged,
  onChangeSearchQuery,
}: BillFilterSubBarProps) {
  const showSearch = totalCount >= 5 || searchQuery.trim().length > 0
  if (flaggedCount === 0 && guardrailAlertCount === 0 && !showSearch) return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/60 px-4 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {flaggedCount > 0 && (
          <button
            type="button"
            onClick={onToggleOnlyFlagged}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium transition ${
              onlyFlagged
                ? 'border-red-700 bg-red-700 text-white'
                : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
            }`}
          >
            <Filter className={`h-3 w-3 ${onlyFlagged ? 'text-white' : 'text-zinc-400'}`} />
            <span>{locale === 'zh' ? '仅看异常行' : 'Flagged Only'}</span>
            <span
              className={`num-tabular font-semibold ${onlyFlagged ? 'text-white' : 'text-red-700'}`}
            >
              {flaggedCount}
            </span>
          </button>
        )}

        {guardrailAlertCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/90 px-2.5 py-0.5 text-xs font-medium text-amber-800">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
            {locale === 'zh'
              ? `录入边界提示 ${guardrailAlertCount} 项`
              : `${guardrailAlertCount} input check${guardrailAlertCount > 1 ? 's' : ''}`}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {showSearch && (
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 h-3 w-3 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder={locale === 'zh' ? '筛选费用名 / 科目...' : 'Filter charge / code...'}
              aria-label={locale === 'zh' ? '筛选账单费用行' : 'Filter bill line items'}
              className="h-7 w-40 rounded-md border border-zinc-200 bg-white pl-6.5 pr-6 text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none sm:w-48"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeSearchQuery('')}
                aria-label={locale === 'zh' ? '清空搜索' : 'Clear search'}
                className="absolute right-1.5 cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        <span className="hidden text-[11px] text-zinc-400 lg:inline">
          {locale === 'zh'
            ? '点击费用行可置顶右侧异常'
            : 'Click row to float findings'}
        </span>
      </div>
    </div>
  )
}
