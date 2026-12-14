import type { CapturedMessage, ContentBlock, MessageRole } from '../types'
import { createSharedEngine } from './engine'
import { createMessage } from './message'

/** 测试用引擎与消息构造器；C 线单测自包含，不依赖 electron。 */
export const engine = createSharedEngine()

let counter = 0

export function text(value: string): ContentBlock {
  return { type: 'text', text: value }
}

export function makeMessage(
  role: MessageRole,
  blocks: ContentBlock[],
  id = `msg_${++counter}`
): CapturedMessage {
  return createMessage(
    {
      engine,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
      newId: () => id
    },
    role,
    blocks
  )
}
