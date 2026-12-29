import type { Locale } from '../i18n'

interface WorkspaceOverlaysProps {
  locale: Locale
  toastMsg: string | null
  globalFileDragging: boolean
}

export function WorkspaceOverlays({
  locale,
  toastMsg,
  globalFileDragging,
}: WorkspaceOverlaysProps) {
  return (
    <>
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toastMsg}
        </div>
      )}
      {globalFileDragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-6 backdrop-blur-xs">
          <div className="max-w-md rounded-xl border border-dashed border-zinc-400 bg-white px-8 py-8 text-center shadow-2xl">
            <p className="text-sm font-semibold text-zinc-950">
              {locale === 'zh'
                ? '松开鼠标，立即在本地解析对账单'
                : 'Drop Debit Note to Parse Locally'}
            </p>
            <p className="mt-1.5 text-xs text-zinc-500">
              {locale === 'zh'
                ? '支持 .xlsx / .csv (UTF-8 & GBK) / 文字型 .pdf · 自动识别单头与合并提单号 · 数据不出本地'
                : 'Supports .xlsx / .csv (UTF-8 & GBK) / digital .pdf · Auto header & merged B/L detection · Local only'}
            </p>
          </div>
        </div>
      )}
    </>
  )
}
