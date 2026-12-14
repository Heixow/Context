import type { TokenUsage } from '../../shared/types'
import { usageFromWire } from '@shared/lib'

/**
 * 从响应尾部嗅探 usage，不消费、不缓存整条响应。
 *
 * 代理链路只旁路观察数据块，绝不等待、不改写；解析失败一律忽略（fail-open）。
 *
 * OpenAI 的 usage 通常在一个 chunk 里给全；Anthropic 的流式响应会分散在
 * `message_start`（input_tokens）和 `message_delta`（output_tokens）里，
 * 所以这里把所有命中的 usage 按分量取最大值合并。
 */
export class UsageSniffer {
  private tail = ''
  private readonly limit: number
  private readonly decoder = new TextDecoder()

  constructor(limit = 64 * 1024) {
    this.limit = limit
  }

  push(chunk: Uint8Array | string): void {
    const text = typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    this.tail = (this.tail + text).slice(-this.limit)
  }

  usage(): TokenUsage | null {
    let promptTokens = 0
    let completionTokens = 0
    let found = false

    const consider = (value: TokenUsage | null): void => {
      if (!value) return
      found = true
      promptTokens = Math.max(promptTokens, value.promptTokens)
      completionTokens = Math.max(completionTokens, value.completionTokens)
    }

    // 非流式响应：整个尾部就是一段 JSON。
    consider(this.parse(this.tail))

    for (const line of this.tail.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') continue
      consider(this.parse(data))
    }

    if (!found) return null
    return {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      source: 'api'
    }
  }

  private parse(text: string): TokenUsage | null {
    const trimmed = text.trim()
    if (!trimmed || trimmed.startsWith('data:')) return null
    try {
      return usageFromWire(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
}
