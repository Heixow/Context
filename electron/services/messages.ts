import type { CapturedMessage, ContentBlock, MessageRole } from '../../shared/types'
import type { Engine } from '../../shared/engine'

export interface MessageDeps {
  engine: Engine
  now: () => Date
  newId: () => string
}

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

export function blocksToPlainText(blocks: ContentBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'text':
          return block.text
        case 'tool_call':
          return `${block.name} ${block.arguments}`
        case 'tool_result':
          return block.content
        case 'image':
          return '[image]'
        case 'unknown':
          return JSON.stringify(block.raw ?? null)
      }
    })
    .filter((part) => part.length > 0)
    .join('\n')
}

export function messageText(message: CapturedMessage): string {
  return message.blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

export function messagePreview(message: CapturedMessage, limit = 80): string {
  const text = messageText(message).replace(/\s+/g, ' ').trim()
  if (!text) {
    const kinds = [...new Set(message.blocks.map((block) => block.type))]
    return kinds.length > 0 ? `[${kinds.join(', ')}]` : '[空消息]'
  }
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}
