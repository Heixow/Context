import { useState, type FormEvent } from 'react'
import type { ChatPreview } from '@shared/types'
import type { SendOutcome } from '@/hooks/useContextData'

interface ComposerProps {
  isMock: boolean
  streaming: boolean
  chatError?: string
  onSend: (text: string) => Promise<SendOutcome>
  onConfirm: (text: string, dropFingerprints: string[]) => Promise<SendOutcome>
  onClearError: () => void
}

export default function Composer({
  isMock,
  streaming,
  chatError,
  onSend,
  onConfirm,
  onClearError
}: ComposerProps) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [localError, setLocalError] = useState<string>()
  const [pending, setPending] = useState<{ text: string; preview: ChatPreview } | null>(null)

  const run = async (value: string, action: () => Promise<SendOutcome>) => {
    setSending(true)
    setLocalError(undefined)
    onClearError()
    const outcome = await action()
    setSending(false)
    if (outcome.status === 'started') {
      setText('')
      setPending(null)
      return
    }
    if (outcome.status === 'needs_confirmation') {
      setPending({ text: value, preview: outcome.preview })
      return
    }
    if (outcome.status === 'error') {
      setLocalError(outcome.message)
      return
    }
    setLocalError('当前是演示模式，不能发送消息。')
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = text.trim()
    if (!value || sending || isMock) return
    void run(value, () => onSend(value))
  }

  const handleConfirm = () => {
    if (!pending || sending) return
    const value = pending.text
    void run(value, () => onConfirm(value, pending.preview.dropCandidates))
  }

  const error = localError ?? chatError
  const droppedMessages =
    pending?.preview.messages.filter((message) =>
      pending.preview.dropCandidates.includes(message.fingerprint)
    ) ?? []

  return (
    <div className="composer-wrap">
      {error && (
        <div className="composer-error" role="alert">
          {error}
        </div>
      )}

      {pending && (
        <div className="preview-panel" role="dialog" aria-label="发送前确认">
          <div className="preview-head">
            <span>发送前确认：将移除 {pending.preview.dropCandidates.length} 条消息</span>
            <button type="button" className="preview-close" onClick={() => setPending(null)}>
              取消
            </button>
          </div>
          <ul className="preview-list">
            {droppedMessages.map((message) => (
              <li key={message.id}>
                <span className="preview-role">{message.role === 'user' ? '用户' : 'AI'}</span>
                <span>{message.preview || '（没有文字内容）'}</span>
              </li>
            ))}
            {droppedMessages.length === 0 && <li>没有需要移除的消息。</li>}
          </ul>
          {pending.preview.issues.length > 0 && (
            <div className="preview-issues" role="alert">
              {pending.preview.issues.map((issue, index) => (
                <span key={`${issue.code}-${issue.messageId ?? 'none'}-${index}`}>
                  {issue.message}
                </span>
              ))}
            </div>
          )}
          <div className="preview-actions">
            <span className="preview-tokens">
              预计输入 {pending.preview.promptTokens.toLocaleString('en-US')} tokens
            </span>
            <button
              type="button"
              className="btn"
              onClick={handleConfirm}
              disabled={sending || pending.preview.issues.length > 0}
            >
              {sending
                ? '发送中'
                : pending.preview.issues.length > 0
                  ? '请先处理检查问题'
                  : '确认发送'}
            </button>
          </div>
        </div>
      )}

      <form className="composer" onSubmit={handleSubmit}>
        <input
          className="composer-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={isMock ? '演示模式：不能发送消息' : '输入消息，发送前会按你的标记移除内容'}
          disabled={isMock || sending}
          aria-label="输入消息"
        />
        <button className="send" type="submit" disabled={isMock || sending || !text.trim()}>
          {sending ? '发送中' : streaming ? '接收中' : '发送'}
        </button>{' '}
      </form>
    </div>
  )
}
