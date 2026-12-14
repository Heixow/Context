import type {
  Annotation,
  CapturedFrame,
  CapturedMessage,
  ContentBlock,
  EffectiveSelection,
  FrameRequest,
  MessageRole,
  TokenUsage,
  ToolDefinition,
  ValidationResult
} from './types'

/**
 * 核心上下文引擎契约（C 线交付）。
 *
 * B 线只依赖本接口，不依赖具体实现；C 的 `shared/lib` 就绪后，只要它满足
 * `Engine`，在 `electron/services/engine/index.ts` 里替换一行即可。
 */
export interface MatchResult {
  messages: CapturedMessage[]
  /** 因 role + 内容指纹命中 drop 而被移除的指纹。 */
  removed: string[]
  /** 因工具调用/结果必须成对而被连带移除的消息 id。 */
  cascadedIds: string[]
}

export interface SeedPayload {
  model: string
  system: string | null
  messages: CapturedMessage[]
  tools: ToolDefinition[]
  request: FrameRequest
}

export interface Engine {
  /** 对 role + 内容计算稳定哈希，忽略 id / 时间等元字段。 */
  fingerprint(role: MessageRole, blocks: ContentBlock[]): string

  /** 粗略 token 估算；逐条值为估算，总量以 API usage 为准。 */
  estimateTokens(text: string): number

  /** 会话内标注合并：同一指纹后写覆盖前写，未标注默认保留。 */
  mergeSelection(annotations: Record<string, Annotation>): EffectiveSelection

  /**
   * 发送前应用有效选择，只作用于 messages。
   * 必须保证工具调用与工具结果成对：移除一方时连带移除另一方。
   */
  applyMatches(messages: CapturedMessage[], selection: EffectiveSelection): MatchResult

  /** 结构校验：角色交替、空消息、工具配对。只保证结构合法，不保证语义完整。 */
  validate(messages: CapturedMessage[]): ValidationResult

  /** 将上游 usage 规范化为 TokenUsage；缺失时由调用方用估算值兜底。 */
  normalizeUsage(input: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }): TokenUsage

  /** 生成可重放的请求体（不含任何凭证）。 */
  buildSeed(payload: SeedPayload): Record<string, unknown>

  /** 生成人类可读的上下文快照。 */
  buildMarkdown(input: {
    frame: CapturedFrame
    messages: CapturedMessage[]
    sessionTitle: string
    selection: EffectiveSelection
  }): string
}
