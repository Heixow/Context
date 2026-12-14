import type {
  AppConfig,
  AppEvent,
  CapturedFrame,
  CapturedMessage,
  ChatPreview,
  ChatSendInput,
  ChatSendResult,
  EffectiveSelection,
  PreviewMessage,
  Session,
  TokenUsage
} from '../../shared/types'
import type { Engine } from '../../shared/engine'
import type { ChatClient } from './upstream'
import { HttpChatClient } from './upstream'
import { AppError, isAppError, toErrorPayload } from './errors'
import { newId } from './ids'
import { messagePreview, createMessage, blocksToPlainText } from './messages'
import type { SessionStore } from './session-store'

export interface ChatPipelineOptions {
  store: SessionStore
  engine: Engine
  config: () => Promise<AppConfig>
  apiKey: () => Promise<string | null>
  emit: (event: AppEvent) => void
  /** 测试注入；默认使用真实 HTTP 客户端。 */
  createClient?: (config: AppConfig, apiKey: string | null) => ChatClient
  now?: () => Date
}

interface ContextBundle {
  session: Session
  /** 会话历史（不含本轮输入），自动匹配只作用于这一段。 */
  history: CapturedMessage[]
  /** 本轮用户输入；永远不会被自动匹配删掉。 */
  userMessage: CapturedMessage
  effective: EffectiveSelection
  candidates: string[]
  promptTokens: number
}

interface ActiveRequest {
  controller: AbortController
  sessionId: string
}

/**
 * 对话请求管线：组装 -> 自动匹配 -> 校验 -> 调用上游（流式）-> 落盘。
 *
 * 落盘时序：帧先以 pending 写入，流结束后更新为 ok/error/aborted。
 * 下一轮以上一帧（含 assistant 回复）为基座，避免把未完成帧当成历史。
 */
export class ChatPipeline {
  private readonly store: SessionStore
  private readonly engine: Engine
  private readonly config: () => Promise<AppConfig>
  private readonly apiKey: () => Promise<string | null>
  private readonly emit: (event: AppEvent) => void
  private readonly createClient: (config: AppConfig, apiKey: string | null) => ChatClient
  private readonly now: () => Date
  private readonly active = new Map<string, ActiveRequest>()
  private readonly busySessions = new Set<string>()

  constructor(options: ChatPipelineOptions) {
    this.store = options.store
    this.engine = options.engine
    this.config = options.config
    this.apiKey = options.apiKey
    this.emit = options.emit
    this.now = options.now ?? (() => new Date())
    this.createClient =
      options.createClient ??
      ((config, apiKey) =>
        new HttpChatClient({
          baseUrl: config.provider.baseUrl,
          apiKey,
          headers: config.provider.headers
        }))
  }

  async preview(input: ChatSendInput): Promise<ChatPreview> {
    const bundle = await this.buildContext(input)
    return this.toPreview(bundle, this.applySelection(bundle, bundle.effective))
  }

  async send(input: ChatSendInput): Promise<ChatSendResult> {
    const config = await this.config()
    const bundle = await this.buildContext(input)

    if (this.busySessions.has(bundle.session.id)) {
      throw new AppError('CONFLICT', '该会话已有请求进行中')
    }
    this.busySessions.add(bundle.session.id)

    let started = false
    try {
      const needsConfirmation =
        config.matching.policy === 'suggest' &&
        input.confirmed !== true &&
        input.dropFingerprints === undefined &&
        bundle.candidates.length > 0

      if (needsConfirmation) {
        return {
          status: 'needs_confirmation',
          preview: this.toPreview(bundle, this.applySelection(bundle, bundle.effective))
        }
      }

      // 显式传入 dropFingerprints 时以它为准（空数组表示本轮全保留）；
      // 否则沿用会话内的有效选择。
      const selection: EffectiveSelection = {}
      if (input.dropFingerprints !== undefined) {
        for (const fingerprint of input.dropFingerprints) selection[fingerprint] = 'drop'
      } else {
        Object.assign(selection, bundle.effective)
      }

      const applied = this.applySelection(bundle, selection)
      const validation = this.engine.validate(applied)
      if (!validation.ok) {
        throw new AppError('VALIDATION_FAILED', '上下文结构校验未通过', {
          issues: validation.issues
        })
      }

      const promptTokens = this.promptTokens(bundle.session.system, applied)
      const frame: CapturedFrame = {
        id: newId('frm'),
        sessionId: bundle.session.id,
        source: 'chat',
        createdAt: this.now().toISOString(),
        model: config.provider.model,
        system: bundle.session.system.trim() ? bundle.session.system : null,
        tools: [],
        messages: applied,
        usage: {
          promptTokens,
          completionTokens: 0,
          totalTokens: promptTokens,
          source: 'estimate'
        },
        request: {
          endpoint: '/v1/chat/completions',
          stream: config.provider.stream,
          temperature: config.provider.temperature,
          maxTokens: config.provider.maxTokens
        },
        response: { status: 'pending' }
      }

      const { evicted } = await this.store.addFrame(frame, config.retention.maxFramesPerSession)
      this.emit({
        type: 'frames:changed',
        sessionId: frame.sessionId,
        reason: 'captured'
      })
      if (evicted.length > 0) {
        this.emit({ type: 'frames:changed', sessionId: frame.sessionId, reason: 'evicted' })
      }

      const requestId = newId('req')
      const controller = new AbortController()
      this.active.set(requestId, { controller, sessionId: bundle.session.id })
      started = true

      // 让 IPC 先把 requestId 返回给渲染层，再开始推送事件，
      // 避免极快响应时 done/delta 先于 send 的 Promise 到达。
      setImmediate(() => {
        void this.run({ frame, config, requestId, controller, sessionId: bundle.session.id })
      })
      return {
        status: 'started',
        requestId,
        sessionId: frame.sessionId,
        frameId: frame.id
      }
    } finally {
      if (!started) this.busySessions.delete(bundle.session.id)
    }
  }

  cancel(requestId: string): boolean {
    const request = this.active.get(requestId)
    if (!request) return false
    request.controller.abort()
    return true
  }

  cancelSession(sessionId: string): void {
    for (const request of this.active.values()) {
      if (request.sessionId === sessionId) request.controller.abort()
    }
  }

  cancelAll(): void {
    for (const request of this.active.values()) request.controller.abort()
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  private async run(args: {
    frame: CapturedFrame
    config: AppConfig
    requestId: string
    controller: AbortController
    sessionId: string
  }): Promise<void> {
    const { frame, config, requestId, controller, sessionId } = args
    let accumulated = ''

    try {
      const apiKey = await this.apiKey()
      const client = this.createClient(config, apiKey)
      const result = await client.stream(
        {
          model: frame.model,
          system: frame.system,
          messages: frame.messages,
          tools: frame.tools,
          request: frame.request,
          stream: config.provider.stream
        },
        {
          onDelta: (delta) => {
            accumulated += delta
            this.emit({
              type: 'chat:delta',
              requestId,
              sessionId,
              frameId: frame.id,
              delta
            })
          }
        },
        controller.signal
      )

      const message = this.buildAssistantMessage(frame, result.text, result.toolCalls)
      const completionTokens =
        result.usage?.completionTokens ??
        this.engine.estimateTokens(blocksToPlainText(message.blocks))
      const usage: TokenUsage = result.usage
        ? {
            ...result.usage,
            promptTokens: result.usage.promptTokens || frame.usage?.promptTokens || 0,
            totalTokens:
              result.usage.totalTokens || (result.usage.promptTokens || 0) + completionTokens
          }
        : {
            promptTokens: frame.usage?.promptTokens ?? 0,
            completionTokens,
            totalTokens: (frame.usage?.promptTokens ?? 0) + completionTokens,
            source: 'estimate'
          }

      const completed: CapturedFrame = {
        ...frame,
        completedAt: this.now().toISOString(),
        usage,
        response: {
          status: 'ok',
          message,
          finishReason: result.finishReason
        }
      }
      await this.store.updateFrame(completed)

      this.emit({
        type: 'chat:done',
        requestId,
        sessionId,
        frameId: frame.id,
        message,
        usage,
        finishReason: result.finishReason
      })
      this.emit({ type: 'frames:changed', sessionId, reason: 'completed' })
    } catch (error) {
      const aborted = controller.signal.aborted || (isAppError(error) && error.code === 'ABORTED')
      const payload = aborted ? { code: 'ABORTED', message: '请求已取消' } : toErrorPayload(error)
      const partial =
        accumulated.trim().length > 0
          ? createMessage(this.messageDeps(), 'assistant', [{ type: 'text', text: accumulated }])
          : undefined

      const failed: CapturedFrame = {
        ...frame,
        completedAt: this.now().toISOString(),
        response: {
          status: aborted ? 'aborted' : 'error',
          message: partial,
          error: payload.message
        }
      }
      await this.store.updateFrame(failed).catch(() => undefined)

      this.emit({ type: 'chat:error', requestId, sessionId, frameId: frame.id, error: payload })
      this.emit({ type: 'frames:changed', sessionId, reason: 'completed' })
    } finally {
      this.active.delete(requestId)
      this.busySessions.delete(sessionId)
    }
  }

  private async buildContext(input: ChatSendInput): Promise<ContextBundle> {
    if (input.text.trim().length === 0) {
      throw new AppError('INVALID_INPUT', '消息不能为空')
    }

    let session: Session
    if (input.sessionId) {
      session = await this.store.getSession(input.sessionId)
      if (input.system !== undefined && input.system !== session.system) {
        session = await this.store.updateSession(session.id, { system: input.system })
      }
    } else {
      session = await this.store.createSession({
        title: this.titleFromText(input.text),
        system: input.system ?? ''
      })
    }

    const history = await this.store.conversationBase(session.id)
    const userMessage = createMessage(this.messageDeps(), 'user', [
      { type: 'text', text: input.text }
    ])

    const selectionFile = await this.store.readSelection(session.id)
    const effective = this.engine.mergeSelection(selectionFile.annotations)
    const candidates = [
      ...new Set(
        history
          .filter((message) => effective[message.fingerprint] === 'drop')
          .map((message) => message.fingerprint)
      )
    ]

    return {
      session,
      history,
      userMessage,
      effective,
      candidates,
      promptTokens: this.promptTokens(session.system, [...history, userMessage])
    }
  }

  /** 自动匹配只作用于历史；本轮输入永远追加在最后，避免同文误伤。 */
  private applySelection(bundle: ContextBundle, selection: EffectiveSelection): CapturedMessage[] {
    const matched = this.engine.applyMatches(bundle.history, selection)
    return [...matched.messages, bundle.userMessage]
  }

  private toPreview(bundle: ContextBundle, applied: CapturedMessage[]): ChatPreview {
    return {
      sessionId: bundle.session.id,
      messages: [...bundle.history, bundle.userMessage].map((message): PreviewMessage => ({
        id: message.id,
        role: message.role,
        fingerprint: message.fingerprint,
        decision:
          message.id !== bundle.userMessage.id && bundle.effective[message.fingerprint] === 'drop'
            ? 'drop'
            : 'keep',
        tokenEstimate: message.tokenEstimate,
        preview: messagePreview(message),
        blocks: message.blocks
      })),
      dropCandidates: bundle.candidates,
      promptTokens: bundle.promptTokens,
      issues: this.engine.validate(applied).issues
    }
  }

  private buildAssistantMessage(
    frame: CapturedFrame,
    text: string,
    toolCalls: { id: string; name: string; arguments: string }[]
  ): CapturedMessage {
    if (!text.trim() && toolCalls.length === 0) {
      throw new AppError('UPSTREAM', '模型返回了空内容')
    }
    return createMessage(this.messageDeps(), 'assistant', [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...toolCalls.map((call, index) => ({
        type: 'tool_call' as const,
        id: call.id || `call_${frame.id}_${index}`,
        name: call.name,
        arguments: call.arguments
      }))
    ])
  }

  private promptTokens(system: string, messages: CapturedMessage[]): number {
    const systemTokens = system.trim() ? this.engine.estimateTokens(system) : 0
    return systemTokens + messages.reduce((total, message) => total + message.tokenEstimate, 0)
  }

  private messageDeps(): { engine: Engine; now: () => Date; newId: () => string } {
    return { engine: this.engine, now: this.now, newId: () => newId('msg') }
  }

  private titleFromText(text: string): string {
    const singleLine = text.replace(/\s+/g, ' ').trim()
    return singleLine.length > 30 ? `${singleLine.slice(0, 30)}…` : singleLine
  }
}
