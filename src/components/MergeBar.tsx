import { useState } from 'react'
import type { MoveOutcome } from '@/hooks/useContextData'
import type { MockSession } from '@/mocks/frame'

interface MergeBarProps {
  sessions: MockSession[]
  currentSessionId: string | null
  selectedCount: number
  onConfirm: (targetSessionId: string) => Promise<MoveOutcome>
  onCancel: () => void
}

export default function MergeBar({
  sessions,
  currentSessionId,
  selectedCount,
  onConfirm,
  onCancel
}: MergeBarProps) {
  const targets = sessions.filter((session) => session.id !== currentSessionId)
  const [target, setTarget] = useState(targets[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const confirm = async () => {
    if (!target) {
      setError('请先选择要移动到的对话。')
      return
    }
    if (selectedCount === 0) {
      setError('请先勾选要合并的请求。')
      return
    }
    setBusy(true)
    setError(undefined)
    const outcome = await onConfirm(target)
    setBusy(false)
    if (!outcome.ok) setError(outcome.message)
  }

  return (
    <div className="merge-bar" role="region" aria-label="合并请求">
      <span className="merge-label">合并请求 · 已选择 {selectedCount} 个</span>
      <select
        className="merge-select"
        value={target}
        onChange={(event) => setTarget(event.target.value)}
        aria-label="移动到哪个对话"
      >
        {targets.length === 0 && <option value="">没有其他对话</option>}
        {targets.map((session) => (
          <option key={session.id} value={session.id}>
            {session.title}
          </option>
        ))}
      </select>
      <button type="button" className="btn" onClick={confirm} disabled={busy}>
        {busy ? '合并中' : '确认合并'}
      </button>
      <button type="button" className="btn btn-ghost" onClick={onCancel}>
        取消
      </button>
      {error && (
        <span className="merge-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
