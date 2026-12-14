import type { CapturedMessage, ContentBlock } from '../types'
import { contentBlocks, isRecord } from './parse'
import { createMessage, type MessageDeps } from './message'

/**
 * 本地 transcript 解析（README 3.2 的备选数据源）。
 *
 * 与请求体捕获不同，transcript 可能已被压缩 / 改写，并非模型真实所见。
 * 这里只接受结构明确的 transcript：`{ role, content }[]`，
 * role 限 user / assistant / tool；system 与 developer 会被忽略（system 应单独存储）。
 */
export function parseTranscript(raw: unknown, deps: MessageDeps): CapturedMessage[] | null {
  if (!Array.isArray(raw)) return null

  const messages: CapturedMessage[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.role !== 'string') continue
    const role = item.role
    if (role !== 'user' && role !== 'assistant' && role !== 'tool') continue

    const blocks: ContentBlock[] = contentBlocks(item.content)
    if (blocks.length === 0) {
      // 空内容视为一条空消息，交给 validate 精确定位，而不是静默丢弃。
      messages.push(createMessage(deps, role, []))
      continue
    }
    messages.push(createMessage(deps, role, blocks))
  }

  // 完全无法识别时返回 null，让调用方明确知道这不是一份合法 transcript。
  return messages.length > 0 ? messages : null
}
