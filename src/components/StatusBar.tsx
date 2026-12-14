import type { MockFrame } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface StatusBarProps {
  frame: MockFrame
  policy: 'auto' | 'suggest'
  isMock?: boolean
}

export default function StatusBar({ frame, policy, isMock }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <span>session · {frame.title}</span>
      <span>frame {frame.id}</span>
      <span>{isMock ? '本地 mock 数据' : '本地运行 · 无数据上传'}</span>
      <span className="right">
        自动匹配 {policy === 'auto' ? '开' : '仅建议'} · 适用 {frame.matchCount} 条 · 保留{' '}
        {formatNumber(frame.keptTokens)} / {formatNumber(frame.tokens)}
      </span>
    </footer>
  )
}
