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
}

export default function Sidebar({
  sessions,
  mergeMode,
  selectedFrameIds,
  onSelectSession,
  onSelectFrame,
  onToggleFrame,
  onToggleMerge
}: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="会话列表">
      <div className="side-head">
        <span>会话</span>
        <button type="button" className="side-action" onClick={onToggleMerge}>
          {mergeMode ? '退出合并' : '＋ 合并'}
        </button>
      </div>

      <div className="search">搜索捕获、消息或工具</div>

      {sessions.map((session) => (
        <div key={session.id} className={session.active ? 'sess sess-on' : 'sess'}>
          <button
            type="button"
            className="sess-main"
            onClick={() => onSelectSession(session.id)}
            disabled={mergeMode}
          >
            <div className="sess-title">{session.title}</div>
            <div className="sess-meta">{session.meta}</div>
          </button>
          {session.frames && session.frames.length > 0 && (
            <div className="frames">
              {session.frames.map((frame) =>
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
      ))}

      {sessions.length === 0 && <div className="sess-meta">暂无会话</div>}

      <div className="side-foot">
        <span className="dot" aria-hidden="true" />
        127.0.0.1:8787 · 代理开启
      </div>
    </aside>
  )
}
