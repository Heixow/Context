import type { MockFrame } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface StatusBarProps {
  frame: MockFrame
  isMock?: boolean
}

export default function StatusBar({ frame, isMock }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <span>session · {frame.title}</span>
      <span>frame {frame.id}</span>
      <span>{isMock ? '本地 mock 数据' : '本地运行 · 无数据上传'}</span>
      <span className="right">
        自动匹配 开 · 适用 {frame.matchCount} 条 · 保留 {formatNumber(frame.keptTokens)} /{' '}
        {formatNumber(frame.tokens)}
      </span>
    </footer>
  )
}
