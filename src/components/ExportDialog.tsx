import { useState } from 'react'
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
    setMessage('当前为 mock 模式，未执行导出。')
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出会话"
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
            <span className="export-title">Markdown 快照</span>
            <span className="export-desc">人类可读的上下文与 keep/drop 标注</span>
            {busy === 'markdown' && <span className="export-busy">导出中…</span>}
          </button>
          <button
            type="button"
            className="export-option"
            onClick={() => void run('seed')}
            disabled={busy !== null}
          >
            <span className="export-title">seed.json</span>
            <span className="export-desc">可直接重放的完整请求体</span>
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
