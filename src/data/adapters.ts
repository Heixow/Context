import { blocksToPlainText, buildTokenCounts, estimateTokens, findNovelWords } from '@shared/lib'
import type {
  CapturedFrame,
  CapturedMessage,
  ContentBlock,
  FrameSummary,
  Session,
  ToolDefinition,
  ValidationIssue
} from '@shared/types'
import type {
  MockBlock,
  MockFrame,
  MockMessage,
  MockSession,
  MockSystemBlock,
  MockToolDef
} from '@/mocks/frame'

function toTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--:--:--'
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function prettyJson(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

export function blocksToView(blocks: ContentBlock[], counts?: Map<string, number>): MockBlock[] {
  return blocks.map((block): MockBlock => {
    switch (block.type) {
      case 'text': {
        const novelWords = counts ? [...findNovelWords(block.text, counts)] : []
        return {
          type: 'text',
          text: block.text,
          novelWords: novelWords.length > 0 ? novelWords : undefined
        }
      }
      case 'tool_call':
        return {
          type: 'tool_use',
          name: block.name,
          target: `调用 ${block.id}`,
          preview: prettyJson(block.arguments)
        }
      case 'tool_result':
        return {
          type: 'tool_result',
          label: block.isError ? '工具错误' : '工具结果',
          tag: block.isError ? '错误' : '结果',
          preview: block.content
        }
      case 'image':
        return { type: 'text', text: `[图片] ${block.url}` }
      default:
        return { type: 'text', text: '[未知内容块]' }
    }
  })
}

export function messageToView(
  message: CapturedMessage,
  dropped: boolean,
  counts?: Map<string, number>
): MockMessage {
  const textBlock = message.blocks.find((block) => block.type === 'text')
  return {
    id: message.id,
    role: message.role === 'user' ? 'user' : 'assistant',
    time: toTime(message.createdAt),
    tokens: message.tokenEstimate,
    blocks: blocksToView(message.blocks, counts),
    dropped,
    fingerprint: message.fingerprint,
    originalRole: message.role,
    preview: textBlock && textBlock.type === 'text' ? textBlock.text.slice(0, 80) : ''
  }
}

function toolToView(tool: ToolDefinition): MockToolDef {
  const schema = tool.parameters === undefined ? '' : JSON.stringify(tool.parameters, null, 2)
  return {
    name: tool.name,
    description: tool.description ?? '',
    schema,
    tokens: estimateTokens(`${tool.name} ${tool.description ?? ''} ${schema}`)
  }
}

export interface FrameViewOptions {
  droppedFingerprints?: Set<string>
  cascadedMessageIds?: Set<string>
  validationIssues?: ValidationIssue[]
  /** 是否计算「上下文重叠高亮」；关闭时文本块不携带 highlights。 */
  showOverlap?: boolean
}

export function frameToView(
  frame: CapturedFrame,
  sessionTitle: string,
  options: FrameViewOptions = {}
): MockFrame {
  const droppedFingerprints = options.droppedFingerprints ?? new Set<string>()
  const cascadedMessageIds = options.cascadedMessageIds ?? new Set<string>()
  const systemText = frame.system ?? ''
  const systemBlocks: MockSystemBlock[] = systemText
    ? [{ id: 'system', label: '系统提示', text: systemText, tokens: estimateTokens(systemText) }]
    : []
  const tools = frame.tools.map(toolToView)

  // 上下文语料：system + tools + 所有消息，用于计算「没在上下文出现」的新增内容高亮。
  const showOverlap = options.showOverlap ?? true
  const tokenCounts = showOverlap
    ? buildTokenCounts([
        frame.system ?? '',
        ...frame.tools.map(
          (tool) =>
            `${tool.name} ${tool.description ?? ''} ${
              tool.parameters === undefined ? '' : JSON.stringify(tool.parameters)
            }`
        ),
        ...frame.messages.map((message) => blocksToPlainText(message.blocks))
      ])
    : undefined

  const messages = frame.messages.map((message) =>
    messageToView(
      message,
      droppedFingerprints.has(message.fingerprint) || cascadedMessageIds.has(message.id),
      tokenCounts
    )
  )

  const systemTokens = systemBlocks.reduce((sum, block) => sum + block.tokens, 0)
  const toolTokens = tools.reduce((sum, tool) => sum + tool.tokens, 0)
  const messageTokens = messages.reduce((sum, message) => sum + message.tokens, 0)
  const total = frame.usage?.totalTokens ?? systemTokens + toolTokens + messageTokens
  const droppedMessages = messages.filter((message) => message.dropped)
  const droppedTokens = droppedMessages.reduce((sum, message) => sum + message.tokens, 0)
  const toolCalls = frame.messages.reduce(
    (sum, message) => sum + message.blocks.filter((block) => block.type === 'tool_call').length,
    0
  )

  return {
    id: frame.id,
    title: sessionTitle,
    time: toTime(frame.createdAt),
    model: frame.model,
    stream: frame.request.stream,
    toolCalls,
    tokens: total,
    keptTokens: Math.max(0, total - droppedTokens),
    droppedTokens,
    matchCount: droppedMessages.length,
    validationOk: (options.validationIssues?.length ?? 0) === 0,
    validationIssues: options.validationIssues ?? [],
    usage: {
      input: frame.usage?.promptTokens ?? total,
      cacheRead: 0,
      cacheCreation: 0
    },
    composition: { system: systemTokens, tools: toolTokens, messages: messageTokens },
    system: systemBlocks,
    tools,
    messages
  }
}

export function sessionsToView(
  sessions: Session[],
  selectedSessionId: string | null,
  frames: FrameSummary[],
  selectedFrameId: string | null
): MockSession[] {
  return sessions.map((session) => ({
    id: session.id,
    title: session.title,
    active: session.id === selectedSessionId,
    meta: `${session.frameCount} 次请求 · 更新于 ${toTime(session.updatedAt).slice(0, 5)}`,
    frames:
      session.id === selectedSessionId
        ? frames.map((frame, index) => ({
            id: frame.id,
            // 帧按最新在前排列，序号让最新一帧取最大值：最早为 1，最新为 N。
            label: String(frames.length - index),
            tokens: frame.promptTokens,
            active: frame.id === selectedFrameId
          }))
        : undefined
  }))
}
