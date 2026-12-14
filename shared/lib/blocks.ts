import type { ContentBlock, TextBlock, ToolCallBlock, ToolResultBlock } from '../types'

/**
 * 内容块类型守卫与纯转换。所有函数均为纯函数，不依赖 Electron / React。
 */

export function isTextBlock(block: ContentBlock): block is TextBlock {
  return block.type === 'text'
}

export function isToolCall(block: ContentBlock): block is ToolCallBlock {
  return block.type === 'tool_call'
}

export function isToolResult(block: ContentBlock): block is ToolResultBlock {
  return block.type === 'tool_result'
}

/** 只取文本块，拼接为纯文本；用于导出与 system 抽取。 */
export function blocksToText(blocks: ContentBlock[]): string {
  return blocks
    .filter(isTextBlock)
    .map((block) => block.text)
    .join('\n')
}

/**
 * 把任意块摊平成用于 token 估算的纯文本。
 * 图片/未知块用稳定占位符代替，保证估算可复现。
 */
export function blocksToPlainText(blocks: ContentBlock[]): string {
  return blocks
    .map((block): string => {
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
