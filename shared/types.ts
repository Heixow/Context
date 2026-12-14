/**
 * 共享领域模型 —— A / B / C 三条线共同依赖的唯一事实来源。
 *
 * 约定：
 * - 这里只放类型，不放实现，避免渲染层把主进程代码打包进去。
 * - 字段变更视为契约变更，需要三条线共同确认（见 docs/team-division.md）。
 */

// ---------------------------------------------------------------------------
// 内容块与消息
// ---------------------------------------------------------------------------

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool'

export interface TextBlock {
  type: 'text'
  text: string
}

export interface ImageBlock {
  type: 'image'
  url: string
  detail?: 'auto' | 'low' | 'high'
}

export interface ToolCallBlock {
  type: 'tool_call'
  /** 上游返回的调用 id，用于与 tool_result 配对。 */
  id: string
  name: string
  /** 原始 JSON 字符串，保持与上游一致，便于重放。 */
  arguments: string
}

export interface ToolResultBlock {
  type: 'tool_result'
  toolCallId: string
  content: string
  isError?: boolean
}

/** 无法识别的块（例如未来新增的多模态 part），原样保留以便重放。 */
export interface UnknownBlock {
  type: 'unknown'
  raw: unknown
}

export type ContentBlock = TextBlock | ImageBlock | ToolCallBlock | ToolResultBlock | UnknownBlock

/**
 * 一条被捕获的消息。
 *
 * - `id` 只标识「这一次出现」，用于界面定位。
 * - `fingerprint` 忽略元字段后由 role + 内容计算，跨帧稳定，是标注与自动匹配的键。
 */
export interface CapturedMessage {
  id: string
  role: MessageRole
  blocks: ContentBlock[]
  fingerprint: string
  tokenEstimate: number
  createdAt: string
}

// ---------------------------------------------------------------------------
// 帧（一次请求的完整快照）
// ---------------------------------------------------------------------------

export type FrameSource = 'chat' | 'proxy'
export type FrameStatus = 'pending' | 'ok' | 'error' | 'aborted'

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** `api` 表示上游 usage，`estimate` 表示本地估算。 */
  source: 'api' | 'estimate'
}

export interface ToolDefinition {
  name: string
  description?: string
  /** JSON Schema，保留原始结构。 */
  parameters?: unknown
  /** 上游定义中的其他字段，导出时原样带回。 */
  raw?: unknown
}

export interface FrameRequest {
  /** 例如 `/v1/chat/completions`，仅用于展示与导出。 */
  endpoint: string
  stream: boolean
  temperature?: number
  maxTokens?: number
  /** messages / system / tools / model 之外的透传参数，导出时合并回去。 */
  extras?: Record<string, unknown>
}

export interface FrameResponse {
  status: FrameStatus
  /** 上游最终返回的 assistant 消息（仅文本与工具调用块）。 */
  message?: CapturedMessage
  finishReason?: string
  error?: string
}

export interface CapturedFrame {
  id: string
  sessionId: string
  source: FrameSource
  createdAt: string
  completedAt?: string
  model: string
  /** 合并后的 system 文本；没有则为 null。 */
  system: string | null
  tools: ToolDefinition[]
  messages: CapturedMessage[]
  usage?: TokenUsage
  request: FrameRequest
  response?: FrameResponse
}

/** 帧列表用的轻量摘要，避免列表页读取完整帧体。 */
export interface FrameSummary {
  id: string
  sessionId: string
  source: FrameSource
  createdAt: string
  model: string
  messageCount: number
  promptTokens: number
  status: FrameStatus
  /** 最后一条用户消息的纯文本预览，最多 80 字。 */
  preview: string
}

// ---------------------------------------------------------------------------
// 会话与标注
// ---------------------------------------------------------------------------

export type SessionKind = 'chat' | 'proxy'

export interface Session {
  id: string
  title: string
  kind: SessionKind
  createdAt: string
  updatedAt: string
  frameCount: number
  /** 该会话下一轮请求使用的 system prompt；空串表示不发送。 */
  system: string
}

export type Decision = 'keep' | 'drop'

export interface Annotation {
  fingerprint: string
  decision: Decision
  /** 最后一次写入时的消息 id；同一指纹可能有多个 id，这里只用于界面定位。 */
  messageId: string
  role: MessageRole
  /** 消息文本预览，便于在标注列表里辨认。 */
  preview: string
  updatedAt: string
}

/** sidecar 文件：与帧分离存储，帧被容量淘汰后标注仍然保留。 */
export interface SelectionFile {
  version: 1
  sessionId: string
  updatedAt: string
  annotations: Record<string, Annotation>
}

/** 合并后的有效选择：fingerprint -> decision。 */
export type EffectiveSelection = Record<string, Decision>

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

export type ValidationCode =
  | 'empty_messages'
  | 'empty_message'
  | 'unknown_role'
  | 'system_in_messages'
  | 'role_alternation'
  | 'tool_call_duplicate_id'
  | 'tool_call_missing_result'
  | 'tool_result_orphan'
  | 'empty_text'

export interface ValidationIssue {
  code: ValidationCode
  message: string
  messageId?: string
  path?: string
}

export interface ValidationResult {
  ok: boolean
  issues: ValidationIssue[]
}

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

export interface ProviderConfig {
  /** OpenAI 兼容的 base URL，例如 https://api.deepseek.com。 */
  baseUrl: string
  model: string
  temperature?: number
  maxTokens?: number
  stream: boolean
  /** 非敏感附加请求头。凭证只允许通过 safeStorage 保存。 */
  headers?: Record<string, string>
}

export interface MatchingConfig {
  /** auto：直接移除命中项；suggest：先返回待移除项，用户确认后发送。 */
  policy: 'auto' | 'suggest'
}

export interface ProxyConfig {
  enabled: boolean
  port: number
  /** 代理转发目标，例如 https://api.deepseek.com。 */
  upstreamBaseUrl: string
}

export interface RetentionConfig {
  maxFramesPerSession: number
}

export interface AppConfig {
  version: 1
  provider: ProviderConfig
  matching: MatchingConfig
  proxy: ProxyConfig
  retention: RetentionConfig
}

export interface ConfigPatch {
  provider?: Partial<ProviderConfig>
  matching?: Partial<MatchingConfig>
  proxy?: Partial<ProxyConfig>
  retention?: Partial<RetentionConfig>
}

export type KeyStorage = 'encrypted' | 'memory' | 'none'

export interface ConfigView extends AppConfig {
  hasApiKey: boolean
  keyStorage: KeyStorage
}

// ---------------------------------------------------------------------------
// 对话
// ---------------------------------------------------------------------------

export interface PreviewMessage {
  id: string
  role: MessageRole
  fingerprint: string
  decision: Decision
  tokenEstimate: number
  preview: string
  blocks: ContentBlock[]
}

export interface ChatPreview {
  sessionId: string
  messages: PreviewMessage[]
  /** 按有效选择应当丢弃的指纹。 */
  dropCandidates: string[]
  promptTokens: number
  issues: ValidationIssue[]
}

export interface ChatSendInput {
  sessionId: string | null
  text: string
  /** 新会话或修改系统提示时传入。 */
  system?: string
  /**
   * 仅建议模式下用户确认后回传的待丢弃指纹。
   * 省略时按配置策略决定：auto 用有效选择，suggest 返回 needs_confirmation。
   */
  dropFingerprints?: string[]
  confirmed?: boolean
}

export type ChatSendResult =
  | {
      status: 'started'
      requestId: string
      sessionId: string
      frameId: string
    }
  | {
      status: 'needs_confirmation'
      preview: ChatPreview
    }

// ---------------------------------------------------------------------------
// 代理
// ---------------------------------------------------------------------------

export interface ProxyStatus {
  running: boolean
  port: number
  url: string | null
  upstreamBaseUrl: string
  captured: number
  lastError?: string
}

// ---------------------------------------------------------------------------
// 事件（主进程 -> 渲染层）
// ---------------------------------------------------------------------------

export interface AppErrorPayload {
  code: string
  message: string
  details?: unknown
}

export interface ChatDeltaEvent {
  type: 'chat:delta'
  requestId: string
  sessionId: string
  frameId: string
  delta: string
}

export interface ChatDoneEvent {
  type: 'chat:done'
  requestId: string
  sessionId: string
  frameId: string
  message: CapturedMessage
  usage: TokenUsage
  finishReason?: string
}

export interface ChatErrorEvent {
  type: 'chat:error'
  requestId: string
  sessionId: string
  frameId: string
  error: AppErrorPayload
}

export interface ProxyStatusEvent {
  type: 'proxy:status'
  status: ProxyStatus
}

export interface FramesChangedEvent {
  type: 'frames:changed'
  sessionId: string
  reason: 'captured' | 'completed' | 'moved' | 'evicted'
}

export type AppEvent =
  ChatDeltaEvent | ChatDoneEvent | ChatErrorEvent | ProxyStatusEvent | FramesChangedEvent

// ---------------------------------------------------------------------------
// IPC 结果与导出
// ---------------------------------------------------------------------------

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppErrorPayload }

export interface AppInfo {
  name: string
  version: string
  electron: string
  platform: string
  dataDir: string
}

export interface ExportResult {
  saved: boolean
  path?: string
  bytes?: number
}

export interface SessionCreateInput {
  title?: string
  system?: string
  kind?: SessionKind
}

/** 导入会话的结果：会话本身 + 导入的帧数量。 */
export interface SessionImportResult {
  session: Session
  frameCount: number
  path: string
}

export interface SessionPatch {
  title?: string
  system?: string
}

export interface SelectionSetInput {
  sessionId: string
  messageId: string
  fingerprint: string
  role: MessageRole
  preview: string
  decision: Decision
}
