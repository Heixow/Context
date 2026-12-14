import { useEffect, useState } from 'react'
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
import { mockFrame, type MockFrame } from '@/mocks/frame'
import { makeStressFrame } from '@/mocks/stress'

function getInitialTheme(): Theme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getFrame(): MockFrame {
  const stress = Number(new URLSearchParams(window.location.search).get('stress'))
  return Number.isFinite(stress) && stress > 0 ? makeStressFrame(Math.min(stress, 2000)) : mockFrame
}

function navigate(query: string): void {
  window.location.href = window.location.pathname + query
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const [frame] = useState<MockFrame>(getFrame)
  const params = new URLSearchParams(window.location.search)
  const view = params.get('view')
  const state = params.get('state')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const toggleTheme = () => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))

  return (
    <div className="app-shell">
      {view === 'kit' ? (
        <KitchenSink theme={theme} onToggleTheme={toggleTheme} onExit={() => navigate('')} />
      ) : (
        <>
          <Titlebar
            theme={theme}
            onToggleTheme={toggleTheme}
            onOpenKit={() => navigate('?view=kit')}
          />
          <TelemetryBar frame={frame} />
          <div className="workspace">
            <Sidebar />
            <main className="main-column">
              <FrameHeader frame={frame} />
              {state === 'loading' ? (
                <div className="state-wrap">
                  <SkeletonTimeline rows={6} />
                </div>
              ) : state === 'empty' ? (
                <div className="state-wrap">
                  <EmptyState
                    title="还没有捕获"
                    description="把客户端指向 127.0.0.1:8787，或在应用内发起一次对话。"
                    actionLabel="打开组件图鉴"
                    onAction={() => navigate('?view=kit')}
                  />
                </div>
              ) : state === 'error' ? (
                <div className="state-wrap">
                  <ErrorState
                    title="配对校验未通过"
                    description="tool_use 已被丢弃，但对应的 tool_result 仍在保留集合中。"
                    actionLabel="重新加载"
                    onAction={() => window.location.reload()}
                  />
                </div>
              ) : (
                <Timeline messages={frame.messages} />
              )}
              <Composer />
            </main>
            <Inspector frame={frame} />
          </div>
          <StatusBar frame={frame} />
        </>
      )}
    </div>
  )
}
