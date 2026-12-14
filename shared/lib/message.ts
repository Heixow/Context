import type { CapturedMessage, ContentBlock, MessageRole } from '../types'
import type { Engine } from '../engine'
import { blocksToPlainText } from './blocks'

/** 组装消息所需的注入依赖，让解析逻辑保持纯函数、可测试。 */
export interface MessageDeps {
  engine: Engine
  now: () => Date
  newId: () => string
}

/** 由 role + 内容块构造一条被捕获的消息；指纹与 token 估算在此一次性写入。 */
export function createMessage(
  deps: MessageDeps,
  role: MessageRole,
  blocks: ContentBlock[]
): CapturedMessage {
  return {
    id: deps.newId(),
    role,
    blocks,
    fingerprint: deps.engine.fingerprint(role, blocks),
    tokenEstimate: deps.engine.estimateTokens(blocksToPlainText(blocks)),
    createdAt: deps.now().toISOString()
  }
}

/** 只取文本块拼成纯文本。 */
export function messageText(message: CapturedMessage): string {
  return message.blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

/** 用于列表/标注里的可读预览；空消息回退到块类型。 */
export function messagePreview(message: CapturedMessage, limit = 80): string {
  const text = messageText(message).replace(/\s+/g, ' ').trim()
  if (!text) {
    const kinds = [...new Set(message.blocks.map((block) => block.type))]
    return kinds.length > 0 ? `[${kinds.join(', ')}]` : '[空消息]'
  }
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}
