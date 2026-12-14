import type { CapturedMessage, ContentBlock, FrameRequest, ToolDefinition } from '../types'
import { blocksToText, isToolCall, isToolResult } from './blocks'
import { createMessage, type MessageDeps } from './message'
import { isRecord } from './guards'

export interface ParsedRequest {
  model: string
  system: string | null
  messages: CapturedMessage[]
  tools: ToolDefinition[]
  request: FrameRequest
}

export interface RequestBuildInput {
  model: string
  system: string | null
  tools: ToolDefinition[]
  request: FrameRequest
  messages: CapturedMessage[]
  stream: boolean
}

export { isRecord }

/**
 * 把 OpenAI 兼容的 content 解析为内容块。
 * 支持字符串、内容块数组（text / image_url），无法识别的 part 原样保留为 unknown 以支持重放。
 */
export function contentBlocks(content: unknown): ContentBlock[] {
  if (content === null || content === undefined) return []
  if (typeof content === 'string') {
    return content.length > 0 ? [{ type: 'text', text: content }] : []
  }
  if (!Array.isArray(content)) {
    return [{ type: 'unknown', raw: content }]
  }

  const blocks: ContentBlock[] = []
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.length > 0) blocks.push({ type: 'text', text: part })
      continue
    }
    if (!isRecord(part)) {
      blocks.push({ type: 'unknown', raw: part })
      continue
    }
    if (part.type === 'text' && typeof part.text === 'string') {
      blocks.push({ type: 'text', text: part.text })
      continue
    }
    if (part.type === 'image_url' && isRecord(part.image_url)) {
      const url = part.image_url.url
      if (typeof url === 'string') {
        const detail = part.image_url.detail
        blocks.push({
          type: 'image',
          url,
          detail:
            detail === 'low' || detail === 'high' ? detail : detail === 'auto' ? 'auto' : undefined
        })
        continue
      }
    }
    blocks.push({ type: 'unknown', raw: part })
  }
  return blocks
}

function toCapturedMessage(
  record: Record<string, unknown>,
  role: 'user' | 'assistant' | 'tool',
  deps: MessageDeps
): CapturedMessage {
  const blocks: ContentBlock[] = []

  if (role === 'tool') {
    const toolCallId = typeof record.tool_call_id === 'string' ? record.tool_call_id : ''
    blocks.push({
      type: 'tool_result',
      toolCallId,
      content: blocksToText(contentBlocks(record.content))
    })
    return createMessage(deps, role, blocks)
  }

  blocks.push(...contentBlocks(record.content))

  if (role === 'assistant' && Array.isArray(record.tool_calls)) {
    for (const call of record.tool_calls) {
      if (!isRecord(call) || !isRecord(call.function)) continue
      const fn = call.function
      if (typeof fn.name !== 'string') continue
      blocks.push({
        type: 'tool_call',
        id: typeof call.id === 'string' ? call.id : '',
        name: fn.name,
        arguments:
          typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {})
      })
    }
  }

  return createMessage(deps, role, blocks)
}

export function parseTools(raw: unknown): ToolDefinition[] {
  if (!Array.isArray(raw)) return []
  const tools: ToolDefinition[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const fn = isRecord(item.function) ? item.function : null
    const name = fn && typeof fn.name === 'string' ? fn.name : null
    if (!name) continue
    const tool: ToolDefinition = {
      name,
      description: fn && typeof fn.description === 'string' ? fn.description : undefined,
      parameters: fn ? fn.parameters : undefined,
      raw: item
    }
    tools.push(tool)
  }
  return tools
}

const WIRE_KEYS = new Set([
  'model',
  'messages',
  'stream',
  'temperature',
  'max_tokens',
  'max_completion_tokens',
  'tools'
])

/**
 * 把 OpenAI 兼容请求体解析为内部模型。
 * 只接受带 messages 数组的 chat completions 请求，其余交由代理原样透传。
 */
export function parseChatRequestBody(raw: unknown, deps: MessageDeps): ParsedRequest | null {
  if (!isRecord(raw) || !Array.isArray(raw.messages)) return null

  const systemParts: string[] = []
  const messages: CapturedMessage[] = []

  for (const item of raw.messages) {
    if (!isRecord(item) || typeof item.role !== 'string') continue
    const role = item.role
    if (role === 'system' || role === 'developer') {
      const text = blocksToText(contentBlocks(item.content))
      if (text) systemParts.push(text)
      continue
    }
    if (role === 'user' || role === 'assistant' || role === 'tool') {
      messages.push(toCapturedMessage(item, role, deps))
    }
  }

  const extras: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (WIRE_KEYS.has(key)) continue
    extras[key] = value
  }

  return {
    model: typeof raw.model === 'string' ? raw.model : '',
    system: systemParts.length > 0 ? systemParts.join('\n\n') : null,
    messages,
    tools: parseTools(raw.tools),
    request: {
      endpoint: '/v1/chat/completions',
      stream: raw.stream === true,
      temperature: typeof raw.temperature === 'number' ? raw.temperature : undefined,
      maxTokens:
        typeof raw.max_tokens === 'number'
          ? raw.max_tokens
          : typeof raw.max_completion_tokens === 'number'
            ? raw.max_completion_tokens
            : undefined,
      extras: Object.keys(extras).length > 0 ? extras : undefined
    }
  }
}

// ---------------------------------------------------------------------------
// Anthropic Messages API（/v1/messages）
// ---------------------------------------------------------------------------

const ANTHROPIC_KEYS = new Set([
  'model',
  'messages',
  'system',
  'stream',
  'temperature',
  'max_tokens',
  'tools'
])

function toolResultContentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) =>
      isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : ''
    )
    .filter((text) => text.length > 0)
    .join('\n')
}

/** 把 Anthropic 的 content 解析为内容块（text / tool_use / tool_result / image）。 */
export function anthropicBlocks(content: unknown): ContentBlock[] {
  if (content === null || content === undefined) return []
  if (typeof content === 'string') {
    return content.length > 0 ? [{ type: 'text', text: content }] : []
  }
  if (!Array.isArray(content)) return [{ type: 'unknown', raw: content }]

  const blocks: ContentBlock[] = []
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.length > 0) blocks.push({ type: 'text', text: part })
      continue
    }
    if (!isRecord(part)) {
      blocks.push({ type: 'unknown', raw: part })
      continue
    }
    if (part.type === 'text' && typeof part.text === 'string') {
      blocks.push({ type: 'text', text: part.text })
      continue
    }
    if (part.type === 'tool_use' && typeof part.name === 'string') {
      blocks.push({
        type: 'tool_call',
        id: typeof part.id === 'string' ? part.id : '',
        name: part.name,
        arguments: JSON.stringify(part.input ?? {})
      })
      continue
    }
    if (part.type === 'tool_result') {
      blocks.push({
        type: 'tool_result',
        toolCallId: typeof part.tool_use_id === 'string' ? part.tool_use_id : '',
        content: toolResultContentText(part.content),
        isError: part.is_error === true ? true : undefined
      })
      continue
    }
    if (part.type === 'image' && isRecord(part.source)) {
      if (part.source.type === 'url' && typeof part.source.url === 'string') {
        blocks.push({ type: 'image', url: part.source.url })
        continue
      }
      if (part.source.type === 'base64' && typeof part.source.data === 'string') {
        const mediaType =
          typeof part.source.media_type === 'string' ? part.source.media_type : 'image/png'
        blocks.push({ type: 'image', url: `data:${mediaType};base64,${part.source.data}` })
        continue
      }
    }
    blocks.push({ type: 'unknown', raw: part })
  }
  return blocks
}

/** Anthropic 工具定义：`{ name, description, input_schema }`。 */
export function parseAnthropicTools(raw: unknown): ToolDefinition[] {
  if (!Array.isArray(raw)) return []
  const tools: ToolDefinition[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string') continue
    tools.push({
      name: item.name,
      description: typeof item.description === 'string' ? item.description : undefined,
      parameters: item.input_schema,
      raw: item
    })
  }
  return tools
}

/**
 * 把 Anthropic Messages 请求体解析为内部模型。
 *
 * 与 OpenAI 的差异：
 * - system 在顶层（字符串或 text 块数组），不在 messages 里；
 * - 工具调用/结果是 assistant / user 消息里的 content 块，没有独立的 tool 角色；
 *   含 tool_result 的消息会被拆成一条 `tool` 消息（便于配对校验）。
 */
export function parseAnthropicRequestBody(raw: unknown, deps: MessageDeps): ParsedRequest | null {
  if (!isRecord(raw) || !Array.isArray(raw.messages)) return null

  const systemParts: string[] = []
  if (typeof raw.system === 'string') {
    if (raw.system.trim()) systemParts.push(raw.system)
  } else if (Array.isArray(raw.system)) {
    for (const part of raw.system) {
      if (typeof part === 'string') systemParts.push(part)
      else if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') {
        systemParts.push(part.text)
      }
    }
  }

  const messages: CapturedMessage[] = []
  for (const item of raw.messages) {
    if (!isRecord(item)) continue
    if (item.role !== 'user' && item.role !== 'assistant') continue
    const blocks = anthropicBlocks(item.content)
    if (blocks.length === 0) continue

    const toolResults = blocks.filter(isToolResult)
    const others = blocks.filter((block) => !isToolResult(block))
    // 先放工具结果（配对校验需要它紧跟在调用之后），再放同一条消息里的文本。
    if (toolResults.length > 0) messages.push(createMessage(deps, 'tool', toolResults))
    if (others.length > 0) messages.push(createMessage(deps, item.role, others))
  }

  const extras: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (ANTHROPIC_KEYS.has(key)) continue
    extras[key] = value
  }

  return {
    model: typeof raw.model === 'string' ? raw.model : '',
    system: systemParts.length > 0 ? systemParts.join('\n\n') : null,
    messages,
    tools: parseAnthropicTools(raw.tools),
    request: {
      endpoint: '/v1/messages',
      stream: raw.stream === true,
      temperature: typeof raw.temperature === 'number' ? raw.temperature : undefined,
      maxTokens: typeof raw.max_tokens === 'number' ? raw.max_tokens : undefined,
      extras: Object.keys(extras).length > 0 ? extras : undefined
    }
  }
}

/** 按请求路径分派解析器：`/messages` 走 Anthropic，其余走 OpenAI 兼容。 */
export function parseProxyRequestBody(
  raw: unknown,
  pathname: string,
  deps: MessageDeps
): ParsedRequest | null {
  if (pathname.endsWith('/messages')) return parseAnthropicRequestBody(raw, deps)
  return parseChatRequestBody(raw, deps)
}

export function toWireTools(tools: ToolDefinition[]): unknown[] {
  return tools.map((tool) => {
    if (isRecord(tool.raw)) return tool.raw
    const fn: Record<string, unknown> = { name: tool.name }
    if (tool.description !== undefined) fn.description = tool.description
    if (tool.parameters !== undefined) fn.parameters = tool.parameters
    return { type: 'function', function: fn }
  })
}

function toWireContent(blocks: ContentBlock[]): unknown {
  const usable = blocks.filter((block) => !isToolCall(block) && !isToolResult(block))
  if (usable.length === 0) return undefined
  if (usable.length === 1 && usable[0].type === 'text') return usable[0].text

  const parts: unknown[] = []
  for (const block of usable) {
    switch (block.type) {
      case 'text':
        parts.push({ type: 'text', text: block.text })
        break
      case 'image': {
        const imageUrl: Record<string, unknown> = { url: block.url }
        if (block.detail) imageUrl.detail = block.detail
        parts.push({ type: 'image_url', image_url: imageUrl })
        break
      }
      case 'unknown':
        parts.push(block.raw)
        break
      default:
        break
    }
  }
  return parts
}

/** 内部消息 -> OpenAI 兼容 wire 消息；一条 tool 消息可能展开成多条。 */
export function toWireMessages(messages: CapturedMessage[]): Record<string, unknown>[] {
  const wire: Record<string, unknown>[] = []

  for (const message of messages) {
    if (message.role === 'tool') {
      const results = message.blocks.filter(isToolResult)
      if (results.length === 0) {
        wire.push({ role: 'tool', tool_call_id: '', content: '' })
        continue
      }
      for (const result of results) {
        wire.push({ role: 'tool', tool_call_id: result.toolCallId, content: result.content })
      }
      continue
    }

    const output: Record<string, unknown> = { role: message.role }
    const content = toWireContent(message.blocks)
    if (content !== undefined) output.content = content

    if (message.role === 'assistant') {
      const calls = message.blocks.filter(isToolCall)
      if (calls.length > 0) {
        output.tool_calls = calls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments }
        }))
        if (content === undefined) output.content = null
      }
    }

    wire.push(output)
  }

  return wire
}

/** 组装真正发给上游的请求体；`extras` 最后写入，保留代理透传的未知参数。 */
export function buildRequestBody(input: RequestBuildInput): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(input.request.extras ?? {}) }
  body.model = input.model
  body.stream = input.stream

  const wireMessages: Record<string, unknown>[] = []
  if (input.system && input.system.trim().length > 0) {
    wireMessages.push({ role: 'system', content: input.system })
  }
  wireMessages.push(...toWireMessages(input.messages))
  body.messages = wireMessages

  if (input.tools.length > 0) body.tools = toWireTools(input.tools)
  if (input.request.temperature !== undefined) body.temperature = input.request.temperature
  if (input.request.maxTokens !== undefined) body.max_tokens = input.request.maxTokens
  if (input.stream && body.stream_options === undefined) {
    body.stream_options = { include_usage: true }
  }

  return body
}

export { blocksToText } from './blocks'
