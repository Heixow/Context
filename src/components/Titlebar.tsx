export type Theme = 'light' | 'dark'

interface TitlebarProps {
  theme: Theme
  policy: 'auto' | 'suggest'
  onToggleTheme: () => void
  onChangePolicy: (policy: 'auto' | 'suggest') => void
  onOpenExport: () => void
  onOpenSettings: () => void
  onOpenContext: () => void
}

export default function Titlebar({
  theme,
  policy,
  onToggleTheme,
  onChangePolicy,
  onOpenExport,
  onOpenSettings,
  onOpenContext
}: TitlebarProps) {
  return (
    <header className="titlebar">
      <div className="brand">
        <span className="mark" aria-hidden="true" />
        上下文查看器
      </div>
      <div className="actions">
        <div className="seg" role="group" aria-label="发送前处理方式">
          <button
            type="button"
            className={policy === 'auto' ? 'seg-item seg-item-on' : 'seg-item'}
            aria-pressed={policy === 'auto'}
            title="发送时自动移除你标记过的内容"
            onClick={() => onChangePolicy('auto')}
          >
            自动应用
          </button>
          <button
            type="button"
            className={policy === 'suggest' ? 'seg-item seg-item-on' : 'seg-item'}
            aria-pressed={policy === 'suggest'}
            title="只做提醒，不自动移除内容"
            onClick={() => onChangePolicy('suggest')}
          >
            仅提示
          </button>
        </div>
        <button type="button" className="tb-btn" onClick={onOpenContext}>
          上下文
        </button>
        <button type="button" className="tb-btn" onClick={onOpenSettings}>
          设置
        </button>
        <button type="button" className="tb-btn" onClick={onOpenExport}>
          导出
        </button>
        <button
          type="button"
          className="tb-btn tb-icon"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
          title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
        >
          {theme === 'dark' ? (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          ) : (
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
            </svg>
          )}
        </button>
      </div>
    </header>
  )
}
