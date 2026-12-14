import { useState } from 'react'
import type { ProxyStatus } from '@shared/types'
import type { MockSession } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface SidebarProps {
  sessions: MockSession[]
  proxy: ProxyStatus | null
  onSelectSession: (sessionId: string) => void
  onSelectFrame: (frameId: string) => void
  onCreateSession: () => void
  onRemoveSession: (sessionId: string) => Promise<string | null>
  onRenameSession: (sessionId: string, title: string) => Promise<string | null>
  onImportSession: () => Promise<string | null>
}

export default function Sidebar({
  sessions,
  proxy,
  onSelectSession,
  onSelectFrame,
  onCreateSession,
  onRemoveSession,
  onRenameSession,
  onImportSession
}: SidebarProps) {
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string>()
  const [importing, setImporting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const normalized = query.trim().toLowerCase()

  const startRename = (session: MockSession) => {
    setError(undefined)
    setEditingId(session.id)
    setDraft(session.title)
  }

  const commitRename = async () => {
    const id = editingId
    if (!id) return
    setEditingId(null)
    const title = draft.trim()
    if (!title) return
    const message = await onRenameSession(id, title)
    if (message) setError(message)
  }

  const handleDelete = async (session: MockSession) => {
    if (
      !window.confirm(
        `确定删除对话「${session.title}」？该对话下的所有请求都会被删除，且无法恢复。`
      )
    ) {
      return
    }
    setError(undefined)
    const message = await onRemoveSession(session.id)
    if (message) setError(message)
  }

  const handleImport = async () => {
    setError(undefined)
    setImporting(true)
    const message = await onImportSession()
    setImporting(false)
    if (message) setError(message)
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
          <button
            type="button"
            className="side-action"
            disabled={importing}
            onClick={() => void handleImport()}
          >
            {importing ? '导入中' : '导入'}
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
              {editingId === session.id ? (
                <div className="sess-main">
                  <input
                    className="sess-title-input"
                    value={draft}
                    autoFocus
                    aria-label="会话名称"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void commitRename()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditingId(null)
                      }
                    }}
                    onBlur={() => void commitRename()}
                  />
                  <div className="sess-meta">{session.meta}</div>
                </div>
              ) : (
                <button
                  type="button"
                  className="sess-main"
                  title="双击重命名"
                  onClick={() => onSelectSession(session.id)}
                  onDoubleClick={() => startRename(session)}
                >
                  <div className="sess-title">{session.title}</div>
                  <div className="sess-meta">{session.meta}</div>
                </button>
              )}
              <button
                type="button"
                className="sess-rename"
                aria-label={`重命名对话「${session.title}」`}
                title="重命名对话"
                onClick={() => startRename(session)}
              >
                ✎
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
                {frames.map((frame) => (
                  <button
                    key={frame.id}
                    type="button"
                    className={frame.active ? 'frame frame-on' : 'frame'}
                    onClick={() => onSelectFrame(frame.id)}
                  >
                    <span>{frame.label}</span>
                    <span>{formatNumber(frame.tokens)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {sessions.length === 0 && <div className="sess-meta">还没有对话</div>}
      {sessions.length > 0 && visibleSessions.length === 0 && (
        <div className="sess-meta">没有找到匹配的内容</div>
      )}

      {error && (
        <div className="side-error" role="alert">
          {error}
        </div>
      )}

      <div className="side-foot">
        <span className={proxy?.running ? 'dot' : 'dot dot-off'} aria-hidden="true" />
        {proxy?.running
          ? `本地代理已开启 · ${proxy.url ?? `127.0.0.1:${proxy.port}`}`
          : '本地代理未开启'}
      </div>
    </aside>
  )
}
