import type { TokenUsage } from '../types'
import { isRecord } from './guards'

/**
 * 粗略 token 估算。
 *
 * 逐条值为启发式估算（README 不变量 7）：ASCII 按 4 字/ token，非 ASCII 每字 1 token。
 * 精确值以 API 返回的 usage 为准。
 */
export function estimateTokens(text: string): number {
  let ascii = 0
  let wide = 0
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (code > 127) wide += 1
    else ascii += 1
  }
  return Math.ceil(ascii / 4) + wide
}

/**
 * 将上游 usage 规范化为 TokenUsage。
 *
 * - 只要 prompt 或 completion 任一项来自上游，就标记为 `api`。
 * - 两者都缺失时由调用方用估算值兜底（此时标记为 `estimate`）。
 */
export function normalizeUsage(input: {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}): TokenUsage {
  const promptTokens = input.promptTokens ?? 0
  const completionTokens = input.completionTokens ?? 0
  const fromApi = input.promptTokens !== undefined || input.completionTokens !== undefined
  return {
    promptTokens,
    completionTokens,
    totalTokens: input.totalTokens ?? promptTokens + completionTokens,
    source: fromApi ? 'api' : 'estimate'
  }
}

/**
 * 从上游响应里解析 usage，同时支持两种协议：
 * - OpenAI：`prompt_tokens` / `completion_tokens` / `total_tokens`；
 * - Anthropic：`input_tokens` / `output_tokens`（可在 `usage`、`message.usage` 或顶层）。
 * 主进程流式客户端与代理嗅探器都走这里，避免重复实现。
 */
export function usageFromWire(raw: unknown): TokenUsage | null {
  if (!isRecord(raw)) return null
  const usage = isRecord(raw.usage)
    ? raw.usage
    : isRecord(raw.message) && isRecord(raw.message.usage)
      ? raw.message.usage
      : raw
  const promptTokens =
    typeof usage.prompt_tokens === 'number'
      ? usage.prompt_tokens
      : typeof usage.input_tokens === 'number'
        ? usage.input_tokens
        : undefined
  const completionTokens =
    typeof usage.completion_tokens === 'number'
      ? usage.completion_tokens
      : typeof usage.output_tokens === 'number'
        ? usage.output_tokens
        : undefined
  if (promptTokens === undefined && completionTokens === undefined) return null
  return normalizeUsage({
    promptTokens,
    completionTokens,
    totalTokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined
  })
}
