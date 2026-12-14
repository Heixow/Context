import type { MockFrame } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface TelemetryBarProps {
  frame: MockFrame
  frameLabel?: string
  isMock?: boolean
}

export default function TelemetryBar({ frame, frameLabel, isMock }: TelemetryBarProps) {
  return (
    <div className="telemetry" role="status" aria-label="帧遥测">
      <span>帧 {frameLabel ?? frame.id}</span>
      <span className="t-sep" aria-hidden="true" />
      <span>输入 {formatNumber(frame.tokens)}</span>
      <span className="t-sep" aria-hidden="true" />
      <span>保留 {formatNumber(frame.keptTokens)}</span>
      <span className="t-sep" aria-hidden="true" />
      <span>丢弃 {formatNumber(frame.droppedTokens)}</span>
      <span className="t-sep" aria-hidden="true" />
      <span>匹配 {frame.matchCount}</span>
      <span className="t-sep" aria-hidden="true" />
      <span className="t-ok">{frame.validationOk ? '校验通过' : '待检查'}</span>
      <span className="t-right">{isMock ? '本地 mock 数据' : '本地 · 127.0.0.1:8787'}</span>
    </div>
  )
}
