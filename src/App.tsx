import { useCallback, useEffect, useMemo, useState } from 'react'
import Titlebar, { type Theme } from '@/components/Titlebar'
import TelemetryBar from '@/components/TelemetryBar'
import Sidebar from '@/components/Sidebar'
import FrameHeader from '@/components/FrameHeader'
import Timeline from '@/components/Timeline'
import Composer from '@/components/Composer'
import Inspector from '@/components/Inspector'
import StatusBar from '@/components/StatusBar'
import KitchenSink from '@/components/KitchenSink'
import SkeletonTimeline from '@/components/SkeletonTimeline'
import EmptyState from '@/components/EmptyState'
import ErrorState from '@/components/ErrorState'
import MergeBar from '@/components/MergeBar'
import ExportDialog from '@/components/ExportDialog'
import SettingsDialog from '@/components/SettingsDialog'
import { useContextData } from '@/hooks/useContextData'
import type { MockMessage } from '@/mocks/frame'

function getInitialTheme(): Theme {
  try {
    const stored = window.localStorage.getItem('acv-theme')
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // file:// 环境下 localStorage 可能不可用
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function updateViewQuery(view: string | null): void {
  const params = new URLSearchParams(window.location.search)
  if (view) params.set('view', view)
  else params.delete('view')
  const query = params.toString()
  window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const [view, setView] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('view')
  )
  const [exportOpen, setExportOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const data = useContextData()
  const params = new URLSearchParams(window.location.search)
  const status = params.get('state') ?? data.status

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem('acv-theme', theme)
    } catch {
      // 无法持久化时仅本次会话生效
    }
  }, [theme])

  const toggleTheme = () => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))

  const openKit = () => {
    setView('kit')
    updateViewQuery('kit')
  }

  const exitKit = () => {
    setView(null)
    updateViewQuery(null)
  }
  const frameLabel = data.sessions
    .find((session) => session.active)
    ?.frames?.find((frame) => frame.active)?.label

  const { setDecision } = data

  const handleToggleDecision = useCallback(
    (message: MockMessage) => {
      if (!message.fingerprint) return
      setDecision({
        messageId: message.id,
        fingerprint: message.fingerprint,
        role: message.originalRole ?? 'assistant',
        preview: message.preview ?? '',
        decision: message.dropped ? 'keep' : 'drop'
      })
    },
    [setDecision]
  )

  const closeExport = useCallback(() => setExportOpen(false), [])

  const messages = useMemo<MockMessage[]>(() => {
    if (!data.streamingText) return data.frame.messages
    return [
      ...data.frame.messages,
      {
        id: 'streaming',
        role: 'assistant',
        time: 'stream',
        tokens: 0,
        blocks: [{ type: 'text', text: data.streamingText }]
      }
    ]
  }, [data.frame.messages, data.streamingText])

  return (
    <div className="app-shell">
      {view === 'kit' ? (
        <KitchenSink theme={theme} onToggleTheme={toggleTheme} onExit={exitKit} />
      ) : (
        <>
          <Titlebar
            theme={theme}
            policy={data.policy}
            model={data.frame.model}
            onToggleTheme={toggleTheme}
            onChangePolicy={data.setPolicy}
            onOpenKit={openKit}
            onOpenExport={() => setExportOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            frameLabel={frameLabel}
          />
          <TelemetryBar frame={data.frame} frameLabel={frameLabel} isMock={data.isMock} />
          {data.mergeMode && (
            <MergeBar
              sessions={data.sessions}
              currentSessionId={data.selectedSessionId}
              selectedCount={data.selectedFrameIds.length}
              onConfirm={data.moveFrames}
              onCancel={data.toggleMerge}
            />
          )}
          <div className="workspace">
            <Sidebar
              sessions={data.sessions}
              mergeMode={data.mergeMode}
              selectedFrameIds={data.selectedFrameIds}
              onSelectSession={data.selectSession}
              onSelectFrame={data.selectFrame}
              onToggleFrame={data.toggleFrameSelection}
              onToggleMerge={data.toggleMerge}
            />
            <main className="main-column">
              <FrameHeader frame={data.frame} />
              {status === 'loading' ? (
                <div className="state-wrap">
                  <SkeletonTimeline rows={6} />
                </div>
              ) : status === 'empty' ? (
                <div className="state-wrap">
                  <EmptyState
                    title="还没有捕获"
                    description="发起一次对话，或把客户端指向本地代理，捕获会出现在这里。"
                    actionLabel={data.isMock ? '打开组件图鉴' : '新建会话'}
                    onAction={data.isMock ? openKit : data.createSession}
                  />
                </div>
              ) : status === 'no-frames' ? (
                <div className="state-wrap">
                  <EmptyState
                    title="该会话还没有帧"
                    description="发送一条消息，或把客户端指向本地代理以生成第一帧。"
                  />
                </div>
              ) : status === 'error' ? (
                <div className="state-wrap">
                  <ErrorState
                    title="加载失败"
                    description={data.error ?? '无法读取会话数据。'}
                    actionLabel="重试"
                    onAction={data.refresh}
                  />
                </div>
              ) : (
                <Timeline
                  messages={messages}
                  reservedTokens={data.frame.composition.system + data.frame.composition.tools}
                  onToggleDecision={handleToggleDecision}
                />
              )}
              <Composer
                isMock={data.isMock}
                streaming={Boolean(data.streamingText)}
                chatError={data.chatError}
                onSend={(text) => data.sendMessage(text)}
                onConfirm={(text, dropFingerprints) =>
                  data.sendMessage(text, dropFingerprints, true)
                }
                onClearError={data.clearChatError}
              />
            </main>
            <Inspector frame={data.frame} />
          </div>
          <StatusBar frame={data.frame} policy={data.policy} isMock={data.isMock} />
          {exportOpen && (
            <ExportDialog
              sessionTitle={data.frame.title}
              onExport={data.exportSession}
              onClose={closeExport}
            />
          )}
          {settingsOpen && (
            <SettingsDialog isMock={data.isMock} onClose={() => setSettingsOpen(false)} />
          )}
        </>
      )}
    </div>
  )
}
