import { useState } from 'react'
import type { MockSession } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface SidebarProps {
  sessions: MockSession[]
  mergeMode: boolean
  selectedFrameIds: string[]
  onSelectSession: (sessionId: string) => void
  onSelectFrame: (frameId: string) => void
  onToggleFrame: (frameId: string) => void
  onToggleMerge: () => void
  onCreateSession: () => void
  onRemoveSession: (sessionId: string) => Promise<string | null>
}

export default function Sidebar({
  sessions,
  mergeMode,
  selectedFrameIds,
  onSelectSession,
  onSelectFrame,
  onToggleFrame,
  onToggleMerge,
  onCreateSession,
  onRemoveSession
}: SidebarProps) {
  const [query, setQuery] = useState('')
  const [deleteError, setDeleteError] = useState<string>()
  const normalized = query.trim().toLowerCase()

  const handleDelete = async (session: MockSession) => {
    if (
      !window.confirm(
        `确定删除对话「${session.title}」？该对话下的所有请求都会被删除，且无法恢复。`
      )
    ) {
      return
    }
    setDeleteError(undefined)
    const message = await onRemoveSession(session.id)
    if (message) setDeleteError(message)
  }
  const visibleSessions = normalized
    ? sessions.filter(
        (session) =>
          session.title.toLowerCase().includes(normalized) ||
          session.frames?.some((frame) => frame.label.toLowerCase().includes(normalized))
      )
    : sessions

  return (
    <aside className="sidebar" aria-label="对话列表">
      <div className="side-head">
        <span>对话</span>
        <div className="side-actions">
          <button type="button" className="side-action" onClick={onCreateSession}>
            ＋ 新建
          </button>
          <button type="button" className="side-action" onClick={onToggleMerge}>
            {mergeMode ? '退出合并' : '合并请求'}
          </button>
        </div>
      </div>

      <input
        className="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜索对话或请求"
        aria-label="搜索对话"
      />

      {visibleSessions.map((session) => {
        const sessionMatches = session.title.toLowerCase().includes(normalized)
        const frames =
          normalized && !sessionMatches
            ? session.frames?.filter((frame) => frame.label.toLowerCase().includes(normalized))
            : session.frames

        return (
          <div key={session.id} className={session.active ? 'sess sess-on' : 'sess'}>
            <div className="sess-row">
              <button
                type="button"
                className="sess-main"
                onClick={() => onSelectSession(session.id)}
                disabled={mergeMode}
              >
                <div className="sess-title">{session.title}</div>
                <div className="sess-meta">{session.meta}</div>
              </button>
              <button
                type="button"
                className="sess-delete"
                aria-label={`删除对话「${session.title}」`}
                title="删除对话"
                onClick={() => void handleDelete(session)}
              >
                ×
              </button>
            </div>
            {frames && frames.length > 0 && (
              <div className="frames">
                {frames.map((frame) =>
                  mergeMode ? (
                    <label key={frame.id} className="frame frame-select">
                      <input
                        type="checkbox"
                        checked={selectedFrameIds.includes(frame.id)}
                        onChange={() => onToggleFrame(frame.id)}
                      />
                      <span>{frame.label}</span>
                      <span>{formatNumber(frame.tokens)}</span>
                    </label>
                  ) : (
                    <button
                      key={frame.id}
                      type="button"
                      className={frame.active ? 'frame frame-on' : 'frame'}
                      onClick={() => onSelectFrame(frame.id)}
                    >
                      <span>{frame.label}</span>
                      <span>{formatNumber(frame.tokens)}</span>
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        )
      })}

      {sessions.length === 0 && <div className="sess-meta">还没有对话</div>}
      {sessions.length > 0 && visibleSessions.length === 0 && (
        <div className="sess-meta">没有找到匹配的内容</div>
      )}

      {deleteError && (
        <div className="side-error" role="alert">
          {deleteError}
        </div>
      )}

      <div className="side-foot">
        <span className="dot" aria-hidden="true" />
        本地代理已开启 · 127.0.0.1:8787
      </div>
    </aside>
  )
}
