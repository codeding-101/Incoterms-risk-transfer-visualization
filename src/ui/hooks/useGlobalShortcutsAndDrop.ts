import { useEffect, useState } from 'react'
import type { WorkspaceView } from '../components/TopBar'

interface UseGlobalShortcutsAndDropParams {
  activeView: WorkspaceView
  hasPasteModal: boolean
  hasFileImportModal: boolean
  hasExportModal: boolean
  hasExtensionsModal: boolean
  hasReferenceModal: boolean
  onCloseTopModal: () => void
  onToggleReferenceModal: () => void
  onSaveToLedger?: () => void
  onOpenDisputeExport?: () => void
  onSwitchView: (view: WorkspaceView) => void
  onDropSupportedFile: (file: File) => void
}

export function useGlobalShortcutsAndDrop({
  activeView,
  hasPasteModal,
  hasFileImportModal,
  hasExportModal,
  hasExtensionsModal,
  hasReferenceModal,
  onCloseTopModal,
  onToggleReferenceModal,
  onSaveToLedger,
  onOpenDisputeExport,
  onSwitchView,
  onDropSupportedFile,
}: UseGlobalShortcutsAndDropParams) {
  const [globalFileDragging, setGlobalFileDragging] = useState(false)

  // Power-user keyboard shortcuts (Alt+1..5 switch workspace tabs, Ctrl/Cmd+S saves to ledger, Alt+E exports, ? opens guide, Esc closes modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        onSaveToLedger?.()
        return
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        onOpenDisputeExport?.()
        return
      }
      if (e.key === 'Escape') {
        if (
          hasPasteModal ||
          hasFileImportModal ||
          hasExportModal ||
          hasExtensionsModal ||
          hasReferenceModal
        ) {
          onCloseTopModal()
        }
        return
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          e.preventDefault()
          onToggleReferenceModal()
          return
        }
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const viewByDigit: Record<string, WorkspaceView> = {
          '1': 'audit',
          '2': 'soa',
          '3': 'compare',
          '4': 'dd',
          '5': 'ledger',
        }
        const nextView = viewByDigit[e.key]
        if (nextView) {
          e.preventDefault()
          onSwitchView(nextView)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    hasPasteModal,
    hasFileImportModal,
    hasExportModal,
    hasExtensionsModal,
    hasReferenceModal,
    onCloseTopModal,
    onToggleReferenceModal,
    onSaveToLedger,
    onOpenDisputeExport,
    onSwitchView,
  ])

  // Global anywhere drag-and-drop for Excel / CSV / TSV / PDF Debit Notes
  useEffect(() => {
    let dragDepth = 0
    const isFileDrag = (e: DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'))

    const onDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e) || hasFileImportModal) return
      e.preventDefault()
      dragDepth += 1
      setGlobalFileDragging(true)
    }
    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e) || hasFileImportModal) return
      e.preventDefault()
    }
    const onDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e) || hasFileImportModal) return
      dragDepth = Math.max(0, dragDepth - 1)
      if (dragDepth === 0) setGlobalFileDragging(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!isFileDrag(e) || hasFileImportModal) return
      e.preventDefault()
      dragDepth = 0
      setGlobalFileDragging(false)
      const file = e.dataTransfer?.files?.[0]
      if (!file || !/\.(?:xlsx|csv|tsv|pdf)$/i.test(file.name)) return
      onDropSupportedFile(file)
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [activeView, hasFileImportModal, onDropSupportedFile])

  return { globalFileDragging }
}
