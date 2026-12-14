import { useEffect, useMemo, useState } from 'react'
import { buildRequestBody } from '@shared/lib'
import type { CapturedFrame } from '@shared/types'

interface ContextDialogProps {
  sessionId: string | null
  fallbackFrame: CapturedFrame | null
  isMock: boolean
  onClose: () => void
}

/**
 * 查看当前会话的完整上下文（模型实际收到的请求体）。
 *
 * 打开时实时读取会话里最新一帧「已作答」的请求，并把助手回复一并拼进 messages，
 * 这样看到的始终是模型回答完毕后的上下文，而不是选中帧或进行中的半成品。
 */
export default function ContextDialog({
  sessionId,
  fallbackFrame,
  isMock,
  onClose
}: ContextDialogProps) {
  const [frame, setFrame] = useState<CapturedFrame | null>(fallbackFrame)
  const [loading, setLoading] = useState(!isMock && Boolean(sessionId))
  const [error, setError] = useState<string>()

  useEffect(() => {
    if (isMock || !sessionId || typeof window.api === 'undefined') {
      setLoading(false)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const list = await window.api.frames.list(sessionId)
        if (cancelled) return
        if (!list.ok) throw new Error(list.error.message)
        // 帧列表最新在前：优先取已完成（模型回答完毕）的一帧。
        const summary = list.data.find((item) => item.status === 'ok') ?? list.data[0]
        if (!summary) {
          setFrame(fallbackFrame)
          return
        }
        const detail = await window.api.frames.get(sessionId, summary.id)
        if (cancelled) return
        if (!detail.ok) throw new Error(detail.error.message)
        setFrame(detail.data)
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionId, isMock, fallbackFrame])

  const seed = useMemo(() => {
    if (!frame) return null
    const messages =
      frame.response?.message === undefined
        ? frame.messages
        : [...frame.messages, frame.response.message]
    return buildRequestBody({
      model: frame.model,
      system: frame.system,
      tools: frame.tools,
      request: frame.request,
      messages,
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
          <h2>当前上下文{frame && frame.response?.status === 'ok' ? '' : '（最近一次请求）'}</h2>
          <button type="button" className="preview-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="dialog-body">
          <p className="context-note">
            这是当前会话最新一轮的完整请求体（含模型回复，可重放，不含密钥）。
          </p>
          {loading ? (
            <p className="context-note">正在读取当前会话的上下文…</p>
          ) : error ? (
            <div className="dialog-error" role="alert">
              {error}
            </div>
          ) : (
            <pre className="context-json">
              {seed ? JSON.stringify(seed, null, 2) : '（当前还没有可展示的上下文）'}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}
