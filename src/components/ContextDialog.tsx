import { useMemo } from 'react'
import { buildRequestBody } from '@shared/lib'
import type { CapturedFrame } from '@shared/types'

interface ContextDialogProps {
  frame: CapturedFrame | null
  onClose: () => void
}

/** 查看当前对话的完整上下文（模型实际收到的、可重放的请求体）。 */
export default function ContextDialog({ frame, onClose }: ContextDialogProps) {
  const seed = useMemo(() => {
    if (!frame) return null
    return buildRequestBody({
      model: frame.model,
      system: frame.system,
      tools: frame.tools,
      request: frame.request,
      messages: frame.messages,
      stream: frame.request.stream
    })
  }, [frame])

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dialog dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-label="当前上下文"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>当前上下文</h2>
          <button type="button" className="preview-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="dialog-body">
          <p className="context-note">这是模型实际收到的完整请求体（可重放，不含密钥）。</p>
          <pre className="context-json">
            {seed ? JSON.stringify(seed, null, 2) : '（当前还没有可展示的上下文）'}
          </pre>
        </div>
      </div>
    </div>
  )
}
