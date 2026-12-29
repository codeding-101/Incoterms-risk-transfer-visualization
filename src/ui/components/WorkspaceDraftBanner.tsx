import { History, RotateCcw, X } from 'lucide-react'
import type { WorkspaceDraftSnapshot } from '@/storage/workspaceDraft'
import type { Locale } from '../i18n'

interface WorkspaceDraftBannerProps {
  locale: Locale
  draft: WorkspaceDraftSnapshot
  onRestore: () => void
  onDiscard: () => void
}

export function WorkspaceDraftBanner({
  locale,
  draft,
  onRestore,
  onDiscard,
}: WorkspaceDraftBannerProps) {
  const timeLabel = draft.savedAt.slice(0, 16).replace('T', ' ')
  const refLabel = draft.shipment.shipmentRef?.trim() || (locale === 'zh' ? '未命名账单' : 'Untitled Bill')

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-zinc-300 bg-white px-4 py-2.5 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center gap-2 text-zinc-700">
        <History className="h-4 w-4 shrink-0 text-zinc-500" />
        <span className="font-semibold text-zinc-950">
          {locale === 'zh' ? '检测到本机未归档草稿' : 'Unsaved Local Draft Found'}
        </span>
        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-800">
          {refLabel}
        </span>
        <span className="text-zinc-500">
          {locale === 'zh'
            ? `${draft.billItems.length} 项费用明细 · 自动暂存于 ${timeLabel}`
            : `${draft.billItems.length} line(s) · auto-saved ${timeLabel}`}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onRestore}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-zinc-950 px-2.5 text-xs font-medium text-white transition hover:bg-zinc-800"
        >
          <RotateCcw className="h-3 w-3" />
          {locale === 'zh' ? '恢复草稿' : 'Restore Draft'}
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-950"
          aria-label={locale === 'zh' ? '清除草稿' : 'Discard draft'}
        >
          <X className="h-3.5 w-3.5" />
          {locale === 'zh' ? '忽略并清除' : 'Discard'}
        </button>
      </div>
    </div>
  )
}
