import type { MockFrame } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface FrameHeaderProps {
  frame: MockFrame
}

export default function FrameHeader({ frame }: FrameHeaderProps) {
  return (
    <div className="frame-head">
      <div>
        <h1>{frame.title}</h1>
        <div className="meta">
          {frame.time} · {frame.model} · {frame.toolCalls} 次工具调用
        </div>
      </div>
      <div className="frame-stats">
        <span>
          <b>{formatNumber(frame.tokens)}</b> tokens
        </span>
        {frame.droppedTokens > 0 && <span>已移除 {formatNumber(frame.droppedTokens)}</span>}
      </div>
    </div>
  )
}
