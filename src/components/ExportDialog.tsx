import { useEffect, useRef, useState } from 'react'
import type { ExportOutcome } from '@/hooks/useContextData'

interface ExportDialogProps {
  sessionTitle: string
  onExport: (format: 'markdown' | 'seed') => Promise<ExportOutcome>
  onClose: () => void
}

export default function ExportDialog({ sessionTitle, onExport, onClose }: ExportDialogProps) {
  const [busy, setBusy] = useState<'markdown' | 'seed' | null>(null)
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<string>()
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = dialogRef.current?.querySelector<HTMLElement>('button:not([disabled])')
    first?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const nodes = [
        ...(dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), select, input, [tabindex]:not([tabindex="-1"])'
        ) ?? [])
      ]
      if (nodes.length === 0) return
      const firstNode = nodes[0]
      const lastNode = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === firstNode) {
        event.preventDefault()
        lastNode.focus()
      } else if (!event.shiftKey && document.activeElement === lastNode) {
        event.preventDefault()
        firstNode.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [onClose])

  const run = async (format: 'markdown' | 'seed') => {
    setBusy(format)
    setMessage(undefined)
    setError(undefined)
    const outcome = await onExport(format)
    setBusy(null)
    if (outcome.status === 'saved') {
      setMessage(outcome.path ? `已保存到 ${outcome.path}` : '已保存。')
      return
    }
    if (outcome.status === 'cancelled') {
      setMessage('已取消保存。')
      return
    }
    if (outcome.status === 'error') {
      setError(outcome.message)
      return
    }
    setMessage('演示模式下不能导出。')
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出对话"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>导出 · {sessionTitle}</h2>
          <button type="button" className="preview-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="dialog-body">
          <button
            type="button"
            className="export-option"
            onClick={() => void run('markdown')}
            disabled={busy !== null}
          >
            <span className="export-title">Markdown 文档</span>
            <span className="export-desc">方便阅读和分享的对话记录，包含哪些内容被移除</span>
            {busy === 'markdown' && <span className="export-busy">导出中…</span>}
          </button>
          <button
            type="button"
            className="export-option"
            onClick={() => void run('seed')}
            disabled={busy !== null}
          >
            <span className="export-title">seed.json</span>
            <span className="export-desc">完整的请求内容，可以用来复现这一次请求</span>
            {busy === 'seed' && <span className="export-busy">导出中…</span>}
          </button>
        </div>
        {message && <div className="dialog-note">{message}</div>}
        {error && (
          <div className="dialog-error" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
