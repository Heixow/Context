import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import MessageCard from '@/components/MessageCard'
import type { MockMessage } from '@/mocks/frame'
import { formatNumber } from '@/utils/format'

interface TimelineProps {
  messages: MockMessage[]
  reservedTokens?: number
  onToggleDecision?: (message: MockMessage) => void
}

export default function Timeline({
  messages,
  reservedTokens = 0,
  onToggleDecision
}: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(-1)

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 150,
    overscan: 6
  })

  useEffect(() => {
    if (activeIndex < 0) return
    virtualizer.scrollToIndex(activeIndex, { align: 'auto' })
    const frameId = requestAnimationFrame(() => {
      const element = scrollRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      element?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frameId)
  }, [activeIndex, virtualizer])

  const last = messages.at(-1)
  const lastId = last?.id ?? ''
  const lastBlock = last?.blocks?.[0]
  const lastTextLength = lastBlock?.type === 'text' ? lastBlock.text.length : 0

  // 多轮滚动：虚拟列表的行高是动态测量的，首次 scrollToIndex 时下方行还没量准，
  // 单次调用经常停在半路。这里连续几帧同时用 scrollToIndex 和 scrollTop 兜底。
  const scrollToLatest = useCallback(() => {
    const index = messages.length - 1
    if (index < 0) return
    let passes = 0
    const run = () => {
      const element = scrollRef.current
      if (!element) return
      virtualizer.scrollToIndex(index, { align: 'end' })
      element.scrollTop = element.scrollHeight
      passes += 1
      if (passes < 4) requestAnimationFrame(run)
    }
    requestAnimationFrame(run)
  }, [messages.length, virtualizer])

  const scrollAnchorRef = useRef<{ id: string; length: number; count: number }>({
    id: '',
    length: 0,
    count: 0
  })

  useEffect(() => {
    if (messages.length === 0) return
    const anchor = scrollAnchorRef.current
    const changed =
      lastId !== anchor.id || lastTextLength > anchor.length || messages.length !== anchor.count
    anchor.id = lastId
    anchor.length = lastTextLength
    anchor.count = messages.length
    if (!changed) return
    scrollToLatest()
  }, [lastId, lastTextLength, messages.length, scrollToLatest])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = messages.length - 1
    let next: number

    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        next = Math.min(last, activeIndex + 1)
        break
      case 'ArrowUp':
      case 'k':
        next = Math.max(0, activeIndex - 1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = last
        break
      case 'PageDown':
        next = Math.min(last, activeIndex + 8)
        break
      case 'PageUp':
        next = Math.max(0, activeIndex - 8)
        break
      default:
        return
    }

    event.preventDefault()
    setActiveIndex(next)
  }

  return (
    <div className="timeline">
      <div className="sysbar">
        <span>系统提示与工具定义共 {formatNumber(reservedTokens)} tokens</span>
        <span>共 {messages.length} 条消息 · 按 J / K 切换</span>
      </div>
      <div
        className="timeline-scroll"
        ref={scrollRef}
        tabIndex={0}
        role="list"
        aria-label="消息列表"
        onKeyDown={handleKeyDown}
      >
        <div className="timeline-inner" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const message = messages[item.index]
            const active = item.index === activeIndex
            return (
              <div
                key={message.id}
                data-index={item.index}
                role="listitem"
                tabIndex={active ? 0 : -1}
                className={active ? 'timeline-item timeline-item-active' : 'timeline-item'}
                style={{ transform: `translateY(${item.start}px)` }}
                onFocus={() => setActiveIndex(item.index)}
                onClick={() => setActiveIndex(item.index)}
                ref={(element) => {
                  if (element) virtualizer.measureElement(element)
                }}
              >
                <MessageCard message={message} onToggleDecision={onToggleDecision} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
