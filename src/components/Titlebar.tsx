export type Theme = 'light' | 'dark'

interface TitlebarProps {
  theme: Theme
  policy: 'auto' | 'suggest'
  model: string
  onToggleTheme: () => void
  onChangePolicy: (policy: 'auto' | 'suggest') => void
  onOpenKit: () => void
  onOpenExport: () => void
  onOpenSettings: () => void
  frameLabel?: string
}

export default function Titlebar({
  theme,
  policy,
  model,
  onToggleTheme,
  onChangePolicy,
  onOpenKit,
  onOpenExport,
  onOpenSettings,
  frameLabel
}: TitlebarProps) {
  return (
    <header className="titlebar">
      <div className="brand">
        <span className="mark" aria-hidden="true" />
        Agent Context Visualizer
      </div>
      <div className="crumbs">
        当前帧 <span aria-hidden="true">›</span> <b>{frameLabel ?? '—'}</b>
      </div>
      <div className="actions">
        <span className="chip">MODEL · {model}</span>
        <div className="seg" role="group" aria-label="自动匹配策略">
          <button
            type="button"
            className={policy === 'auto' ? 'seg-item seg-item-on' : 'seg-item'}
            aria-pressed={policy === 'auto'}
            onClick={() => onChangePolicy('auto')}
          >
            自动生效
          </button>
          <button
            type="button"
            className={policy === 'suggest' ? 'seg-item seg-item-on' : 'seg-item'}
            aria-pressed={policy === 'suggest'}
            onClick={() => onChangePolicy('suggest')}
          >
            仅建议
          </button>
        </div>
        <button type="button" className="theme-btn" onClick={onOpenSettings}>
          设置
        </button>
        <button type="button" className="theme-btn" onClick={onOpenExport}>
          导出
        </button>
        <button type="button" className="theme-btn" onClick={onOpenKit} aria-label="打开组件图鉴">
          KIT
        </button>
        <button
          type="button"
          className="theme-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? '切换到亮色主题' : '切换到暗色主题'}
        >
          {theme === 'dark' ? 'DARK' : 'LIGHT'}
        </button>
      </div>
    </header>
  )
}
