import { memo } from 'react'
import type { MockBlock, MockMessage } from '@/mocks/frame'
import MarkdownText from '@/utils/markdown'
import { formatNumber } from '@/utils/format'

function renderBlock(block: MockBlock, index: number) {
  switch (block.type) {
    case 'text':
      return (
        <div className="md" key={index}>
          <MarkdownText source={block.text} novelWords={block.novelWords} />
        </div>
      )
    case 'list':
      return (
        <ul key={index}>
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )
    case 'tool_use':
      return (
        <div className="tooluse" key={index}>
          <div className="tool-head">
            <span className="tool-name">{block.name}</span>
            <span>{block.target}</span>
            <span className="tag">工具调用</span>
          </div>
          <pre className="code">{block.preview}</pre>
        </div>
      )
    case 'tool_result':
      return (
        <div className="toolresult" key={index}>
          <div className="tool-head">
            <span className="tool-name">工具结果</span>
            <span>{block.label}</span>
            <span className="tag">{block.tag}</span>
          </div>
          <pre className="code">{block.preview}</pre>
        </div>
      )
    default:
      return null
  }
}

interface MessageCardProps {
  message: MockMessage
  onToggleDecision?: (message: MockMessage) => void
}

function MessageCard({ message, onToggleDecision }: MessageCardProps) {
  return (
    <article className={message.dropped ? 'msg msg-dropped' : 'msg'}>
      <div className="msg-head">
        <span className="role">{message.role === 'user' ? '用户' : 'AI'}</span>
        <span className="time">{message.time}</span>
        {message.dropped ? (
          <span className="drop-tag">已移除</span>
        ) : (
          <span className="tok">{formatNumber(message.tokens)} tokens</span>
        )}
        {onToggleDecision && message.fingerprint && (
          <button
            type="button"
            className={message.dropped ? 'decision-btn decision-on' : 'decision-btn'}
            aria-pressed={message.dropped ?? false}
            title={message.dropped ? '让模型重新看到这条消息' : '发送时不再包含这条消息'}
            onClick={() => onToggleDecision(message)}
          >
            {message.dropped ? '恢复' : '移除'}
          </button>
        )}
      </div>
      <div className="msg-body">{message.blocks.map(renderBlock)}</div>
    </article>
  )
}

export default memo(MessageCard)
