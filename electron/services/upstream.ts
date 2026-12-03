import type { CapturedMessage, FrameRequest, TokenUsage, ToolDefinition } from '../../shared/types'
import { AppError, isAbortError, isAppError } from './errors'
import { SseDecoder } from './sse'
import { buildRequestBody, isRecord } from './wire'

export interface ChatRequest {
  model: string
  system: string | null
  messages: CapturedMessage[]
  tools: ToolDefinition[]
  request: FrameRequest
  stream: boolean
}

export interface UpstreamToolCall {
  id: string
  name: string
  arguments: string
}

export interface UpstreamResult {
  text: string
  toolCalls: UpstreamToolCall[]
  usage?: TokenUsage
  finishReason?: string
}

export interface UpstreamHandlers {
  onDelta(text: string): void
}

export interface ChatClient {
  stream(
    request: ChatRequest,
    handlers: UpstreamHandlers,
    signal: AbortSignal
  ): Promise<UpstreamResult>
}

export interface HttpChatClientOptions {
  baseUrl: string
  apiKey: string | null
  headers?: Record<string, string>
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`
}

function usageFrom(raw: unknown): TokenUsage | undefined {
  if (!isRecord(raw)) return undefined
  const promptTokens = typeof raw.prompt_tokens === 'number' ? raw.prompt_tokens : undefined
  const completionTokens =
    typeof raw.completion_tokens === 'number' ? raw.completion_tokens : undefined
  if (promptTokens === undefined && completionTokens === undefined) return undefined
  return {
    promptTokens: promptTokens ?? 0,
    completionTokens: completionTokens ?? 0,
    totalTokens:
      typeof raw.total_tokens === 'number'
        ? raw.total_tokens
        : (promptTokens ?? 0) + (completionTokens ?? 0),
    source: 'api'
  }
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (isRecord(part) && part.type === 'text' && typeof part.text === 'string') return part.text
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

interface LinkedAbort {
  signal: AbortSignal
  timedOut(): boolean
  dispose(): void
}

function linkAbort(user: AbortSignal, timeoutMs: number): LinkedAbort {
  const controller = new AbortController()
  let timedOut = false

  const onAbort = () => controller.abort(user.reason)
  if (user.aborted) controller.abort(user.reason)
  else user.addEventListener('abort', onAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('upstream timeout'))
  }, timeoutMs)

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      user.removeEventListener('abort', onAbort)
    }
  }
}

interface DeltaState {
  text: string
  toolCalls: Map<number, UpstreamToolCall>
  finishReason?: string
  usage?: TokenUsage
}

function emptyState(): DeltaState {
  return { text: '', toolCalls: new Map() }
}

function applyChunk(state: DeltaState, chunk: unknown): string {
  if (!isRecord(chunk)) return ''
  if (chunk.usage) state.usage = usageFrom(chunk.usage) ?? state.usage

  if (!Array.isArray(chunk.choices) || chunk.choices.length === 0) return ''
  const choice = chunk.choices[0]
  if (!isRecord(choice)) return ''

  if (typeof choice.finish_reason === 'string') state.finishReason = choice.finish_reason

  const delta = isRecord(choice.delta)
    ? choice.delta
    : isRecord(choice.message)
      ? choice.message
      : null
  if (!delta) return ''

  let text = ''
  if (typeof delta.content === 'string') text = delta.content

  if (Array.isArray(delta.tool_calls)) {
    for (const raw of delta.tool_calls) {
      if (!isRecord(raw)) continue
      const index = typeof raw.index === 'number' ? raw.index : state.toolCalls.size
      const current = state.toolCalls.get(index) ?? { id: '', name: '', arguments: '' }
      if (typeof raw.id === 'string' && raw.id) current.id = raw.id
      if (isRecord(raw.function)) {
        if (typeof raw.function.name === 'string' && raw.function.name) {
          current.name = raw.function.name
        }
        if (typeof raw.function.arguments === 'string') {
          current.arguments += raw.function.arguments
        }
      }
      state.toolCalls.set(index, current)
    }
  }

  return text
}

/**
 * OpenAI 兼容的流式客户端。
 *
 * - 只负责网络与协议解析；上下文组装、落盘、错误事件都在管线层。
 * - 上游错误统一抛 AppError，details 不含请求头，避免密钥泄漏。
 */
export class HttpChatClient implements ChatClient {
  private readonly options: HttpChatClientOptions

  constructor(options: HttpChatClientOptions) {
    this.options = options
  }

  async stream(
    request: ChatRequest,
    handlers: UpstreamHandlers,
    signal: AbortSignal
  ): Promise<UpstreamResult> {
    const fetchImpl = this.options.fetchImpl ?? fetch
    const linked = linkAbort(signal, this.options.timeoutMs ?? 300_000)

    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: request.stream ? 'text/event-stream' : 'application/json',
        ...(this.options.headers ?? {})
      }
      if (this.options.apiKey) headers.authorization = `Bearer ${this.options.apiKey}`

      const body = buildRequestBody({
        model: request.model,
        system: request.system,
        tools: request.tools,
        request: request.request,
        messages: request.messages,
        stream: request.stream
      })

      let response: Response
      try {
        response = await fetchImpl(chatCompletionsUrl(this.options.baseUrl), {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: linked.signal
        })
      } catch (error) {
        throw this.normalizeError(error, signal, linked)
      }

      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new AppError(
          'UPSTREAM',
          `上游返回 HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`,
          { status: response.status }
        )
      }

      const contentType = response.headers.get('content-type') ?? ''
      if (!request.stream || contentType.includes('application/json')) {
        return await this.readJsonResponse(response)
      }
      return await this.readSseResponse(response, handlers, signal, linked)
    } finally {
      linked.dispose()
    }
  }

  private async readJsonResponse(response: Response): Promise<UpstreamResult> {
    let raw: unknown
    try {
      raw = await response.json()
    } catch (error) {
      throw new AppError('UPSTREAM', `解析上游响应失败: ${(error as Error).message}`)
    }
    const state = emptyState()
    applyChunk(state, raw)
    if (!state.text) {
      const message =
        isRecord(raw) && Array.isArray(raw.choices) && isRecord(raw.choices[0])
          ? raw.choices[0].message
          : null
      if (isRecord(message)) state.text = textFromContent(message.content)
    }
    return {
      text: state.text,
      toolCalls: [...state.toolCalls.values()],
      usage: state.usage,
      finishReason: state.finishReason
    }
  }

  private async readSseResponse(
    response: Response,
    handlers: UpstreamHandlers,
    signal: AbortSignal,
    linked: LinkedAbort
  ): Promise<UpstreamResult> {
    if (!response.body) throw new AppError('UPSTREAM', '上游响应没有 body')

    const reader = response.body.getReader()
    const decoder = new SseDecoder()
    const state = emptyState()

    const consume = (events: ReturnType<SseDecoder['push']>) => {
      for (const event of events) {
        if (event.data.trim() === '[DONE]') continue
        let chunk: unknown
        try {
          chunk = JSON.parse(event.data)
        } catch {
          continue
        }
        const delta = applyChunk(state, chunk)
        if (delta) {
          state.text += delta
          handlers.onDelta(delta)
        }
      }
    }

    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) consume(decoder.push(value))
      }
      consume(decoder.flush())
    } catch (error) {
      throw this.normalizeError(error, signal, linked)
    } finally {
      reader.releaseLock()
    }

    return {
      text: state.text,
      toolCalls: [...state.toolCalls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call),
      usage: state.usage,
      finishReason: state.finishReason
    }
  }

  private normalizeError(
    error: unknown,
    userSignal: AbortSignal,
    linked: LinkedAbort | null
  ): AppError {
    if (isAppError(error)) return error
    if (userSignal.aborted) return new AppError('ABORTED', '请求已取消')
    if (linked?.timedOut()) return new AppError('UPSTREAM', '请求上游超时')
    if (isAbortError(error)) return new AppError('ABORTED', '请求已取消')
    const message = error instanceof Error ? error.message : String(error)
    return new AppError('UPSTREAM', `请求上游失败: ${message}`)
  }
}
