import { estimateTokens } from '@shared/lib'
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

export function blocksToView(blocks: ContentBlock[]): MockBlock[] {
  return blocks.map((block): MockBlock => {
    switch (block.type) {
      case 'text':
        return { type: 'text', text: block.text }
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
          tag: block.isError ? 'error' : 'result',
          preview: block.content
        }
      case 'image':
        return { type: 'text', text: `[图片] ${block.url}` }
      default:
        return { type: 'text', text: '[未知内容块]' }
    }
  })
}

export function messageToView(message: CapturedMessage, dropped: boolean): MockMessage {
  const textBlock = message.blocks.find((block) => block.type === 'text')
  return {
    id: message.id,
    role: message.role === 'user' ? 'user' : 'assistant',
    time: toTime(message.createdAt),
    tokens: message.tokenEstimate,
    blocks: blocksToView(message.blocks),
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
  const messages = frame.messages.map((message) =>
    messageToView(
      message,
      droppedFingerprints.has(message.fingerprint) || cascadedMessageIds.has(message.id)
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
    meta: `${session.frameCount} 帧 · 更新于 ${toTime(session.updatedAt).slice(0, 5)}`,
    frames:
      session.id === selectedSessionId
        ? frames.map((frame, index) => ({
            id: frame.id,
            label: `#${index + 1} · ${toTime(frame.createdAt).slice(0, 5)}`,
            tokens: frame.promptTokens,
            active: frame.id === selectedFrameId
          }))
        : undefined
  }))
}
